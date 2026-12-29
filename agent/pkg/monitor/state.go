package monitor

import (
	"context"
	"math"
	"runtime"
	"slices"
	"time"

	"github.com/nezhahq/agent/model"
	"github.com/nezhahq/agent/pkg/monitor/disk"
	"github.com/nezhahq/agent/pkg/monitor/frequency"
	pb "github.com/nezhahq/agent/proto"
)

var cpuFrequencyProbe = frequency.Get

func GetState(config *model.AgentConfig, skipConnectionCount bool, skipProcsCount bool) *model.HostState {
	var result model.HostState
	freqContext, cancelFrequency := context.WithTimeout(context.Background(), time.Second)
	freq := cpuFrequencyProbe(freqContext)
	cancelFrequency()
	result.CPUFrequencyMHz, result.CPUFrequencyKind = freq.MHz, freq.Kind

	cpuState := tryStat(context.Background(), CPU, cpuStateProbe)
	if len(cpuState) > 0 {
		result.CPU = cpuState[0]
	}

	virtualMemory, err := virtualMemoryProbe()
	if err != nil {
		printf("mem.VirtualMemory error: %v", err)
	} else {
		if virtualMemory.Used > math.MaxInt64 && runtime.GOOS == "linux" {
			result.MemUsed = virtualMemory.Total - virtualMemory.Free
		} else {
			result.MemUsed = virtualMemory.Used
		}
		if runtime.GOOS != "windows" && runtime.GOOS != "darwin" {
			result.SwapUsed = virtualMemory.SwapTotal - virtualMemory.SwapFree
		}
	}
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
		swapMemory, err := swapMemoryProbe()
		if err != nil {
			printf("mem.SwapMemory error: %v", err)
		} else {
			result.SwapUsed = swapMemory.Used
		}
	}

	result.DiskUsed, result.ConfigIssues = getDiskUsed(config)
	diskIO := diskIOStateProbe(context.Background())
	result.DiskReadSpeed, result.DiskWriteSpeed, result.DiskIOAvailable = diskIO.ReadSpeed, diskIO.WriteSpeed, diskIO.Available
	loadState := tryStat(context.Background(), Load, loadStateProbe)
	result.Load1 = loadState.Load1
	result.Load5 = loadState.Load5
	result.Load15 = loadState.Load15

	if !skipProcsCount {
		processIDs, err := processIDsProbe()
		if err != nil {
			printf("process.Pids error: %v", err)
			result.ConfigIssues |= uint32(pb.ConfigIssue_PROCESS_READ_FAILED)
		} else {
			result.ProcessCount = uint64(len(processIDs))
		}
	}

	if config != nil && config.Temperature {
		go updateTemperatureStat()
		temperatureLock.RLock()
		result.Temperatures = slices.Clone(temperatureStat)
		temperatureLock.RUnlock()
	}
	if config != nil && config.GPU {
		// One collection feeds both fields: GPU stays populated for dashboards
		// that predate GPUs.
		stats := tryStat(context.Background(), GPU, gpuStatProbe)
		result.GPU = make([]float64, len(stats))
		result.GPUs = make([]model.GPUStat, len(stats))
		for i, g := range stats {
			result.GPU[i] = g.Utilization
			result.GPUs[i] = model.GPUStat{
				Name:              g.Name,
				Utilization:       g.Utilization,
				MemoryUsed:        g.MemoryUsed,
				MemoryTotal:       g.MemoryTotal,
				SharedMemoryUsed:  g.SharedMemoryUsed,
				SharedMemoryTotal: g.SharedMemoryTotal,
			}
		}
	}

	if config != nil && (config.GPU || config.Temperature) {
		stateLock.Lock()
		if config.GPU && statDataFetchAttempts[GPU] >= maxDeviceDataFetchAttempts {
			result.ConfigIssues |= uint32(pb.ConfigIssue_GPU_READ_FAILED)
		}
		if config.Temperature && statDataFetchAttempts[Temperatures] >= maxDeviceDataFetchAttempts {
			result.ConfigIssues |= uint32(pb.ConfigIssue_TEMPERATURE_READ_FAILED)
		}
		stateLock.Unlock()
	}
	metricLock.RLock()
	result.ConfigIssues |= networkIssues
	result.NetInTransfer, result.NetOutTransfer = netInTransfer, netOutTransfer
	result.NetworkCounterEpoch = networkCounterEpoch
	result.NetworkInterfaces = slices.Clone(networkInterfaceSpeeds)
	result.NetInSpeed, result.NetOutSpeed = netInSpeed, netOutSpeed
	result.Uptime = uint64(time.Since(cachedBootTime).Seconds())
	metricLock.RUnlock()
	if !skipConnectionCount {
		connectionState, err := connStateProbe(context.Background())
		if err != nil || len(connectionState) < 2 {
			result.ConfigIssues |= uint32(pb.ConfigIssue_CONNECTION_READ_FAILED)
		} else {
			result.TcpConnCount, result.UdpConnCount = connectionState[0], connectionState[1]
		}
	}
	return &result
}

func getDiskUsed(config *model.AgentConfig) (uint64, uint32) {
	var allowlist []string
	if config != nil {
		allowlist = config.HardDrivePartitionAllowlist
	}
	ctx := context.WithValue(context.Background(), disk.DiskKey, allowlist)
	used, err := diskStateProbe(ctx)
	var issues uint32
	if err != nil {
		issues |= uint32(pb.ConfigIssue_DISK_READ_FAILED)
	}
	if len(allowlist) > 1 {
		seen := make(map[string]bool, len(allowlist))
		for _, name := range allowlist {
			if seen[name] {
				issues |= uint32(pb.ConfigIssue_DISK_DUPLICATE)
				break
			}
			seen[name] = true
		}
	}
	return used, issues
}

func updateTemperatureStat() {
	if !updateTempStatus.CompareAndSwap(false, true) {
		return
	}
	defer func() {
		updateTempStatus.Store(false)
		temperatureUpdated()
	}()

	stat := tryStat(context.Background(), Temperatures, temperatureProbe)
	temperatureLock.Lock()
	temperatureStat = stat
	temperatureLock.Unlock()
}
