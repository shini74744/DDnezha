package model

import (
	"fmt"

	pb "github.com/nezhahq/nezha/proto"
)

const (
	_ = iota

	MTReportHostState
)

type NetworkInterfaceSpeed struct {
	InTransfer        uint64 `json:"in_transfer"`
	OutTransfer       uint64 `json:"out_transfer"`
	CountersAvailable bool   `json:"counters_available"`
	CounterEpoch      string `json:"counter_epoch,omitempty"`
	Name              string `json:"name"`
	InSpeed           uint64 `json:"in_speed"`
	OutSpeed          uint64 `json:"out_speed"`
	Available         bool   `json:"available"`
}

type SensorTemperature struct {
	Name        string
	Temperature float64
}

type HostState struct {
	NetworkInterfaces   []NetworkInterfaceSpeed `json:"network_interfaces,omitempty"`
	NICSelectionResetID string                  `json:"-"`
	ConfigIssues        uint32                  `json:"-"`

	NetworkCounterEpoch string              `json:"network_counter_epoch,omitempty"`
	CPUFrequencyMHz     float64             `json:"cpu_frequency_mhz,omitempty"`
	CPUFrequencyKind    string              `json:"cpu_frequency_kind,omitempty"`
	CPU                 float64             `json:"cpu,omitempty"`
	MemUsed             uint64              `json:"mem_used,omitempty"`
	SwapUsed            uint64              `json:"swap_used,omitempty"`
	DiskUsed            uint64              `json:"disk_used,omitempty"`
	DiskReadSpeed       uint64              `json:"disk_read_speed,omitempty"`
	DiskWriteSpeed      uint64              `json:"disk_write_speed,omitempty"`
	DiskIOAvailable     bool                `json:"disk_io_available,omitempty"`
	NetInTransfer       uint64              `json:"net_in_transfer,omitempty"`
	NetOutTransfer      uint64              `json:"net_out_transfer,omitempty"`
	NetInSpeed          uint64              `json:"net_in_speed,omitempty"`
	NetOutSpeed         uint64              `json:"net_out_speed,omitempty"`
	Uptime              uint64              `json:"uptime,omitempty"`
	Load1               float64             `json:"load_1,omitempty"`
	Load5               float64             `json:"load_5,omitempty"`
	Load15              float64             `json:"load_15,omitempty"`
	TcpConnCount        uint64              `json:"tcp_conn_count,omitempty"`
	UdpConnCount        uint64              `json:"udp_conn_count,omitempty"`
	ProcessCount        uint64              `json:"process_count,omitempty"`
	Temperatures        []SensorTemperature `json:"temperatures,omitempty"`
	GPU                 []float64           `json:"gpu,omitempty"`
	GPUs                []GPUStat           `json:"gpus,omitempty"`
}

// GPUStat carries per-card figures, index-aligned with Host.GPU. Memory is in
// MiB and stays zero for vendors that do not report it, so MemoryTotal == 0
// means "unknown" rather than "no memory".
type GPUStat struct {
	Name              string  `json:"name,omitempty"`
	SharedMemoryUsed  uint64  `json:"shared_memory_used,omitempty"`
	SharedMemoryTotal uint64  `json:"shared_memory_total,omitempty"`
	Utilization       float64 `json:"utilization"`
	MemoryUsed        uint64  `json:"memory_used,omitempty"`
	MemoryTotal       uint64  `json:"memory_total,omitempty"`
}

func (s *HostState) PB() *pb.State {
	gs := make([]*pb.State_GPU, 0, len(s.GPUs))
	for _, g := range s.GPUs {
		gs = append(gs, &pb.State_GPU{
			Name:              g.Name,
			Utilization:       g.Utilization,
			MemoryUsed:        g.MemoryUsed,
			MemoryTotal:       g.MemoryTotal,
			SharedMemoryUsed:  g.SharedMemoryUsed,
			SharedMemoryTotal: g.SharedMemoryTotal,
		})
	}

	var ts []*pb.State_SensorTemperature
	for _, t := range s.Temperatures {
		ts = append(ts, &pb.State_SensorTemperature{
			Name:        t.Name,
			Temperature: t.Temperature,
		})
	}

	nics := make([]*pb.State_NetworkInterface, 0, len(s.NetworkInterfaces))
	for _, n := range s.NetworkInterfaces {
		nics = append(nics, &pb.State_NetworkInterface{Name: n.Name, InSpeed: n.InSpeed, OutSpeed: n.OutSpeed, Available: n.Available, InTransfer: n.InTransfer, OutTransfer: n.OutTransfer, CountersAvailable: n.CountersAvailable, CounterEpoch: n.CounterEpoch})
	}
	return &pb.State{
		NetworkInterfaces:   nics,
		NicSelectionResetId: s.NICSelectionResetID,
		ConfigIssues:        s.ConfigIssues,
		NetworkCounterEpoch: s.NetworkCounterEpoch,
		CpuFrequencyMhz:     s.CPUFrequencyMHz,
		CpuFrequencyKind:    s.CPUFrequencyKind,
		Cpu:                 s.CPU,
		MemUsed:             s.MemUsed,
		SwapUsed:            s.SwapUsed,
		DiskUsed:            s.DiskUsed,
		DiskReadSpeed:       s.DiskReadSpeed,
		DiskWriteSpeed:      s.DiskWriteSpeed,
		DiskIoAvailable:     s.DiskIOAvailable,
		NetInTransfer:       s.NetInTransfer,
		NetOutTransfer:      s.NetOutTransfer,
		NetInSpeed:          s.NetInSpeed,
		NetOutSpeed:         s.NetOutSpeed,
		Uptime:              s.Uptime,
		Load1:               s.Load1,
		Load5:               s.Load5,
		Load15:              s.Load15,
		TcpConnCount:        s.TcpConnCount,
		UdpConnCount:        s.UdpConnCount,
		ProcessCount:        s.ProcessCount,
		Temperatures:        ts,
		Gpu:                 s.GPU,
		Gpus:                gs,
	}
}

func PB2State(s *pb.State) HostState {
	var gs []GPUStat
	for _, g := range s.GetGpus() {
		gs = append(gs, GPUStat{
			Name:              g.GetName(),
			SharedMemoryUsed:  g.GetSharedMemoryUsed(),
			SharedMemoryTotal: g.GetSharedMemoryTotal(),
			Utilization:       g.GetUtilization(),
			MemoryUsed:        g.GetMemoryUsed(),
			MemoryTotal:       g.GetMemoryTotal(),
		})
	}

	var ts []SensorTemperature
	for _, t := range s.GetTemperatures() {
		ts = append(ts, SensorTemperature{
			Name:        t.GetName(),
			Temperature: t.GetTemperature(),
		})
	}

	return HostState{
		NetworkInterfaces:   decodeNetworkInterfaces(s.GetNetworkInterfaces()),
		NICSelectionResetID: s.GetNicSelectionResetId(),
		ConfigIssues:        s.GetConfigIssues(),
		NetworkCounterEpoch: s.GetNetworkCounterEpoch(),
		CPUFrequencyMHz:     s.GetCpuFrequencyMhz(),
		CPUFrequencyKind:    s.GetCpuFrequencyKind(),
		CPU:                 s.GetCpu(),
		MemUsed:             s.GetMemUsed(),
		SwapUsed:            s.GetSwapUsed(),
		DiskUsed:            s.GetDiskUsed(),
		DiskReadSpeed:       s.GetDiskReadSpeed(),
		DiskWriteSpeed:      s.GetDiskWriteSpeed(),
		DiskIOAvailable:     s.GetDiskIoAvailable(),
		NetInTransfer:       s.GetNetInTransfer(),
		NetOutTransfer:      s.GetNetOutTransfer(),
		NetInSpeed:          s.GetNetInSpeed(),
		NetOutSpeed:         s.GetNetOutSpeed(),
		Uptime:              s.GetUptime(),
		Load1:               s.GetLoad1(),
		Load5:               s.GetLoad5(),
		Load15:              s.GetLoad15(),
		TcpConnCount:        s.GetTcpConnCount(),
		UdpConnCount:        s.GetUdpConnCount(),
		ProcessCount:        s.GetProcessCount(),
		Temperatures:        ts,
		GPUs:                gs,
		GPU:                 s.GetGpu(),
	}
}

type Host struct {
	Platform        string   `json:"platform,omitempty"`
	PlatformVersion string   `json:"platform_version,omitempty"`
	CPU             []string `json:"cpu,omitempty"`
	MemTotal        uint64   `json:"mem_total,omitempty"`
	DiskTotal       uint64   `json:"disk_total,omitempty"`
	SwapTotal       uint64   `json:"swap_total,omitempty"`
	Arch            string   `json:"arch,omitempty"`
	Virtualization  string   `json:"virtualization,omitempty"`
	BootTime        uint64   `json:"boot_time,omitempty"`
	Version         string   `json:"version,omitempty"`
	Capabilities    []string `json:"capabilities,omitempty"`
	GPU             []string `json:"gpu,omitempty"`
}

func (h *Host) PB() *pb.Host {
	return &pb.Host{
		Platform:        h.Platform,
		PlatformVersion: h.PlatformVersion,
		Cpu:             h.CPU,
		MemTotal:        h.MemTotal,
		DiskTotal:       h.DiskTotal,
		SwapTotal:       h.SwapTotal,
		Arch:            h.Arch,
		Virtualization:  h.Virtualization,
		BootTime:        h.BootTime,
		Version:         h.Version,
		Capabilities:    h.Capabilities,
		Gpu:             h.GPU,
	}
}

// Filter returns a new instance of Host with some fields redacted.
func (h *Host) Filter() *Host {
	return &Host{
		Platform:       h.Platform,
		CPU:            h.CPU,
		MemTotal:       h.MemTotal,
		DiskTotal:      h.DiskTotal,
		SwapTotal:      h.SwapTotal,
		Arch:           h.Arch,
		Virtualization: h.Virtualization,
		BootTime:       h.BootTime,
		GPU:            h.GPU,
	}
}

func PB2Host(h *pb.Host) Host {
	return Host{
		Platform:        h.GetPlatform(),
		PlatformVersion: h.GetPlatformVersion(),
		CPU:             h.GetCpu(),
		MemTotal:        h.GetMemTotal(),
		DiskTotal:       h.GetDiskTotal(),
		SwapTotal:       h.GetSwapTotal(),
		Arch:            h.GetArch(),
		Virtualization:  h.GetVirtualization(),
		BootTime:        h.GetBootTime(),
		Version:         h.GetVersion(),
		Capabilities:    h.GetCapabilities(),
		GPU:             h.GetGpu(),
	}
}

type IP struct {
	IPv4Addr string `json:"ipv4_addr,omitempty"`
	IPv6Addr string `json:"ipv6_addr,omitempty"`
}

func (p *IP) Join() string {
	if p.IPv4Addr != "" && p.IPv6Addr != "" {
		return fmt.Sprintf("%s/%s", p.IPv4Addr, p.IPv6Addr)
	} else if p.IPv4Addr != "" {
		return p.IPv4Addr
	}
	return p.IPv6Addr
}

type GeoIP struct {
	IP          IP     `json:"ip,omitempty"`
	CountryCode string `json:"country_code,omitempty"`
}

func PB2GeoIP(p *pb.GeoIP) GeoIP {
	pbIP := p.GetIp()
	return GeoIP{
		IP: IP{
			IPv4Addr: pbIP.GetIpv4(),
			IPv6Addr: pbIP.GetIpv6(),
		},
	}
}
