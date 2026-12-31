//go:build linux

package agent

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/nezhahq/nezha/integration/agentcompat/internal/workspace"
)

func agentBuildSpec(sourceDir string) workspace.BuildSpec {
	return workspace.BuildSpec{Name: "agent", SourceDir: sourceDir, Package: "./cmd/agent", Tags: []string{"agentcompat"}, Ldflags: []string{"-X", "github.com/nezhahq/agent/pkg/monitor.Version=v2.1.0"}}
}

func (agent *Agent) prepareFixture(ctx context.Context, config AgentStartConfig) error {
	if err := agent.prepareConfig(config); err != nil {
		return err
	}
	if err := agent.prepareFMObserver(config); err != nil {
		return err
	}
	if err := agent.prepareBinary(ctx, config); err != nil {
		return err
	}
	if err := agent.stageInstallation(); err != nil {
		return err
	}
	if err := agent.grantWorkspaceOwnership(config); err != nil {
		return err
	}
	agent.prepareEnvironment(config)
	return nil
}

func (agent *Agent) prepareConfig(config AgentStartConfig) error {
	configPath, err := agent.workspace.PayloadPath("config.yml")
	if err != nil {
		return err
	}
	agent.configPath = configPath
	content := fmt.Sprintf("server: %q\nclient_secret: %q\nuuid: %q\ndisable_auto_update: true\ndisable_command_execute: false\ndisable_nat: false\nreport_delay: 1\nip_report_period: 30\nskip_connection_count: %t\ntls: %t\ninsecure_tls: false\ndebug: %t\n", config.Endpoint, config.Secret, config.UUID, config.SkipConnectionCount, config.TLS, config.Debug)
	if err := os.WriteFile(configPath, []byte(content), 0o600); err != nil {
		return fmt.Errorf("write agent config: %w", err)
	}
	if !config.TLS || config.CAFilePath == "" {
		return nil
	}
	ca, err := os.ReadFile(config.CAFilePath)
	if err != nil {
		return fmt.Errorf("read agent CA certificate: %w", err)
	}
	caPath, err := agent.workspace.PayloadPath("agent-ca.crt")
	if err != nil {
		return err
	}
	if err := os.WriteFile(caPath, ca, 0o600); err != nil {
		return fmt.Errorf("write agent CA certificate: %w", err)
	}
	agent.caFilePath = caPath
	return nil
}

func (agent *Agent) prepareFMObserver(config AgentStartConfig) error {
	if config.FMObserverRunID == "" {
		return nil
	}
	agent.fmObserverPath = fmObserverSocketPath(agent.workspace.Root())
	observer, err := newFMProducerObserver(agent.fmObserverPath)
	if err != nil {
		return err
	}
	agent.fmObserver = observer
	return nil
}

func (agent *Agent) prepareBinary(ctx context.Context, config AgentStartConfig) error {
	if config.PreparedBinary != nil {
		binaryPath, release, err := config.PreparedBinary.acquire()
		if err != nil {
			return err
		}
		agent.binaryPath = binaryPath
		agent.releaseBinary = release
		agent.releasePending = true
		return nil
	}
	binaryPath, err := agent.workspace.Build(ctx, agentBuildSpec(config.SourceDir))
	if err != nil {
		return err
	}
	agent.binaryPath = binaryPath
	return nil
}

// stageInstallation gives each fixture the same layout as an installed Agent.
// A prepared build is shared by inode and never chowned with the per-node
// payload. Standalone fixtures own a private copy.
func (agent *Agent) stageInstallation() error {
	dir := filepath.Dir(agent.configPath)
	agent.executablePath = filepath.Join(dir, "DDnezha")
	if agent.releaseBinary != nil {
		if err := os.Link(agent.binaryPath, agent.executablePath); err != nil {
			return fmt.Errorf("link prepared test agent: %w", err)
		}
		return os.WriteFile(filepath.Join(dir, ".DDnezha-owned"), []byte("DDnezha\n"), 0600)
	}
	src, err := os.Open(agent.binaryPath)
	if err != nil {
		return fmt.Errorf("open fixture binary: %w", err)
	}
	defer src.Close()
	out, err := os.OpenFile(agent.executablePath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("stage fixture binary: %w", err)
	}
	if _, err := io.Copy(out, src); err != nil {
		return fmt.Errorf("copy fixture binary: %w", errors.Join(err, out.Close()))
	}
	// Only the owner may run a fully copied fixture.
	if err := errors.Join(out.Chmod(0o500), out.Close()); err != nil {
		return fmt.Errorf("finalize fixture binary: %w", err)
	}
	return os.WriteFile(filepath.Join(dir, ".DDnezha-owned"), []byte("DDnezha\n"), 0600)
}

func (agent *Agent) grantWorkspaceOwnership(config AgentStartConfig) error {
	if config.Credential == nil {
		return nil
	}
	root, err := os.OpenRoot(agent.workspace.Root())
	if err != nil {
		return fmt.Errorf("open agent workspace ownership root: %w", err)
	}
	defer root.Close()
	paths := make([]string, 0)
	if err := fs.WalkDir(root.FS(), ".", func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("agent workspace symlink is not allowed: %s", path)
		}
		if config.PreparedBinary != nil && filepath.Join(agent.workspace.Root(), path) == agent.executablePath {
			return nil
		}
		paths = append(paths, path)
		return nil
	}); err != nil {
		return fmt.Errorf("grant agent workspace ownership: %w", err)
	}
	for _, path := range paths {
		file, err := root.Open(path)
		if err != nil {
			return fmt.Errorf("grant agent workspace ownership: %w", err)
		}
		// Chown the opened descriptor so a concurrent pathname swap cannot retarget ownership.
		chownErr := file.Chown(int(config.Credential.Uid), int(config.Credential.Gid))
		closeErr := file.Close()
		if err := errors.Join(chownErr, closeErr); err != nil {
			return fmt.Errorf("grant agent workspace ownership: %w", err)
		}
	}
	return nil
}

func (agent *Agent) prepareEnvironment(config AgentStartConfig) {
	environment := filteredEnvironment()
	// The service logger may go to the system journal. Capture transport
	// warnings on stderr for the fixture that verifies TLS rejection.
	if config.TLS && config.Debug {
		environment = append(environment, "GRPC_GO_LOG_SEVERITY_LEVEL=warning")
	}
	if config.FMObserverRunID != "" {
		environment = append(environment, "AGENTCOMPAT_FM_OBSERVER_SOCKET="+agent.fmObserverPath, "AGENTCOMPAT_FM_OBSERVER_RUN_ID="+config.FMObserverRunID)
	}
	if config.TLS && agent.caFilePath != "" {
		environment = append(environment, "SSL_CERT_FILE="+agent.caFilePath)
	}
	agent.environment = append([]string(nil), environment...)
}
