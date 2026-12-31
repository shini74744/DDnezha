//go:build agentcompat

package workflowpolicy_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/nezhahq/nezha/integration/agentcompat/internal/testpaths"
	"github.com/nezhahq/nezha/integration/agentcompat/internal/workflowpolicy"
	"github.com/stretchr/testify/require"
	"gopkg.in/yaml.v3"
)

type agentQualityWorkflow struct {
	Triggers map[string]agentQualityTrigger `yaml:"on"`
	Jobs     map[string]agentQualityJob     `yaml:"jobs"`
}

type agentQualityTrigger struct {
	Branches    []string `yaml:"branches"`
	Paths       []string `yaml:"paths"`
	PathsIgnore []string `yaml:"paths-ignore"`
}

type agentQualityJob struct {
	Name      string               `yaml:"name"`
	Needs     []string             `yaml:"needs"`
	Condition string               `yaml:"if"`
	Runner    string               `yaml:"runs-on"`
	Strategy  agentQualityStrategy `yaml:"strategy"`
	Steps     []agentQualityStep   `yaml:"steps"`
}

type agentQualityStrategy struct {
	Matrix agentQualityMatrix `yaml:"matrix"`
}

type agentQualityMatrix struct {
	OperatingSystems []string `yaml:"os"`
}

type agentQualityStep struct {
	Run string `yaml:"run"`
}

// The bundled Agent is built and tested by the dashboard repository. Pick by
// source identity, never by file existence: a missing workflow must still fail.
func bundledAgent(t *testing.T) bool {
	t.Helper()
	root := repositoryRoot(t)
	source, err := testpaths.AgentSource(root)
	require.NoError(t, err)
	return source == filepath.Join(root, "agent")
}

func verifyBundledAgentWorkflow(t *testing.T) {
	t.Helper()
	root := repositoryRoot(t)
	data, err := os.ReadFile(filepath.Join(root, ".github", "workflows", "agent-release.yml"))
	require.NoError(t, err)
	var workflow struct {
		Flow     qualityWorkflow `yaml:",inline"`
		Defaults struct {
			Run struct {
				Directory string `yaml:"working-directory"`
			} `yaml:"run"`
		} `yaml:"defaults"`
	}
	require.NoError(t, yaml.Unmarshal(data, &workflow))
	require.Equal(t, "agent", workflow.Defaults.Run.Directory)
	require.Contains(t, workflow.Flow.Triggers.Push.Branches, "main")
	require.Contains(t, workflow.Flow.Triggers.PullRequest.Branches, "main")
	require.Equal(t, map[string]string{"contents": "read"}, workflow.Flow.Permissions)
	testJob := workflow.Flow.Jobs["test"]
	require.ElementsMatch(t, []string{"ubuntu-latest", "windows-latest", "macos-latest"}, testJob.Strategy.Matrix.OS)
	require.Equal(t, "${{ matrix.os }}", testJob.RunsOn)
	require.NotEmpty(t, testJob.Steps)
	checkout := testJob.Steps[0]
	requireActionRepository(t, checkout.Uses, "actions/checkout")
	require.Empty(t, checkout.With.Repository)
	require.Empty(t, checkout.With.Ref)
	require.NotNil(t, checkout.With.PersistCredentials)
	require.False(t, *checkout.With.PersistCredentials)
	tests := testJob.stepNamed(t, "Tests and vet")
	require.Equal(t, "go test -mod=readonly ./...\ngo vet -mod=readonly ./...", strings.TrimSpace(tests.Run))
	require.Contains(t, testJob.stepNamed(t, "Race tests and installer safety").Run, "go test -mod=readonly -race ./...")
	require.Contains(t, testJob.stepNamed(t, "Build two native lifecycle versions").Run, "./cmd/agent")
	var doc yaml.Node
	require.NoError(t, yaml.Unmarshal(data, &doc))
	build := mappingNodeValue(mappingNodeValue(doc.Content[0], "jobs"), "build")
	require.NotNil(t, build)
	needs := mappingNodeValue(build, "needs")
	require.NotNil(t, needs)
	require.Equal(t, "test", needs.Value)
	require.NotEmpty(t, workflow.Flow.Jobs["build"].stepNamed(t, "Build checked release package").Run)
}

func TestPolicy_AgentQualityWorkflow(t *testing.T) {
	if bundledAgent(t) {
		verifyBundledAgentWorkflow(t)
		return
	}
	// Given
	path := agentWorkflowPath(t)
	data, err := os.ReadFile(path)
	require.NoError(t, err)
	require.NoError(t, workflowpolicy.Verify(data, workflowpolicy.RepositoryAgent))
	var workflow agentQualityWorkflow
	require.NoError(t, yaml.Unmarshal(data, &workflow))

	// When
	ordinaryJob, hasOrdinaryJob := workflow.Jobs["tests"]
	qualityJob, hasQualityJob := workflow.Jobs["linux-race-quality"]
	stressJob, hasStressJob := workflow.Jobs["agentcompat-stress"]
	aggregator, hasAggregator := workflow.Jobs["agent-quality-required"]

	// Then
	require.True(t, hasOrdinaryJob)
	require.True(t, hasQualityJob)
	require.True(t, hasStressJob)
	require.True(t, hasAggregator)
	require.Len(t, workflow.Jobs, 4)
	require.Equal(t, []string{"main"}, workflow.Triggers["push"].Branches)
	require.Equal(t, []string{"main"}, workflow.Triggers["pull_request"].Branches)
	require.Contains(t, workflow.Triggers, "merge_group")
	for _, trigger := range workflow.Triggers {
		require.Empty(t, trigger.Paths)
		require.Empty(t, trigger.PathsIgnore)
	}
	require.ElementsMatch(t, []string{"ubuntu-latest", "windows-latest", "macos-latest"}, ordinaryJob.Strategy.Matrix.OperatingSystems)
	requireWorkflowCommands(t, ordinaryJob.Steps, "go test -mod=readonly -count=1 ./...")
	require.Equal(t, "ubuntu-24.04", qualityJob.Runner)
	requireWorkflowCommands(t, qualityJob.Steps,
		"go test -mod=readonly -race -shuffle=on -count=1 ./...",
		"go vet ./...",
		"test -z \"$(git ls-files -co --exclude-standard '*.go' -z | xargs -0 gofmt -l)\"",
		"go build ./cmd/agent",
	)
	require.NotEmpty(t, stressJob)
	require.ElementsMatch(t, []string{"tests", "linux-race-quality", "agentcompat-stress"}, aggregator.Needs)
	require.Equal(t, "agent-quality-required", aggregator.Name)
	require.Equal(t, "${{ always() }}", aggregator.Condition)
	requireWorkflowCommands(t, aggregator.Steps,
		"test \"${{ needs.tests.result }}\" = success\ntest \"${{ needs.linux-race-quality.result }}\" = success\ntest \"${{ needs.agentcompat-stress.result }}\" = success\n",
	)
}

func requireWorkflowCommands(t *testing.T, steps []agentQualityStep, commands ...string) {
	t.Helper()
	actualCommands := make([]string, 0, len(steps))
	for _, step := range steps {
		if step.Run != "" {
			actualCommands = append(actualCommands, step.Run)
		}
	}
	require.ElementsMatch(t, commands, actualCommands)
}

// Use the same explicit source override as the Agent harness instead of assuming
// every checkout is named "agent" beside the Dashboard repository.
func agentWorkflowPath(t *testing.T) string {
	t.Helper()
	source, err := testpaths.AgentSource(repositoryRoot(t))
	require.NoError(t, err)
	return filepath.Join(source, ".github", "workflows", "test.yml")
}

func TestPolicy_AgentWorkflowUsesConfiguredCheckout(t *testing.T) {
	source := t.TempDir()
	t.Setenv("AGENT_SOURCE", source)
	require.Equal(t, filepath.Join(source, ".github", "workflows", "test.yml"), agentWorkflowPath(t))
}
