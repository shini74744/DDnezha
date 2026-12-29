package model

import (
	pb "github.com/nezhahq/agent/proto"
)

type NetworkInterfaceSpeed struct {
	InTransfer, OutTransfer uint64
	CountersAvailable       bool
	CounterEpoch            string
	Name                    string
	InSpeed                 uint64
	OutSpeed                uint64
	Available               bool
}

type SensorTemperature struct {
	Name        string
	Temperature float64
}

type HostState struct {
	NetworkInterfaces   []NetworkInterfaceSpeed
	NetworkCounterEpoch string
	ConfigIssues        uint32
	CPUFrequencyMHz     float64
	CPUFrequencyKind    string
	CPU                 float64
	MemUsed             uint64
	SwapUsed            uint64
	DiskUsed            uint64
	DiskReadSpeed       uint64
	DiskWriteSpeed      uint64
	DiskIOAvailable     bool
	NetInTransfer       uint64
	NetOutTransfer      uint64
	NetInSpeed          uint64
	NetOutSpeed         uint64
	Uptime              uint64
	Load1               float64
	Load5               float64
	Load15              float64
	TcpConnCount        uint64
	UdpConnCount        uint64
	ProcessCount        uint64
	Temperatures        []SensorTemperature
	GPU                 []float64
	GPUs                []GPUStat
}

// GPUStat carries per-card figures. Memory is in MiB and stays zero on
// vendors that do not report it, so MemoryTotal == 0 means "unknown".
type GPUStat struct {
	Name              string // Optional identity supplied by the same per-card query.
	Utilization       float64
	MemoryUsed        uint64
	MemoryTotal       uint64
	SharedMemoryUsed  uint64
	SharedMemoryTotal uint64
}

func (s *HostState) PB() *pb.State {
	var ts []*pb.State_SensorTemperature
	for _, t := range s.Temperatures {
		ts = append(ts, &pb.State_SensorTemperature{
			Name:        t.Name,
			Temperature: t.Temperature,
		})
	}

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

	nics := make([]*pb.State_NetworkInterface, 0, len(s.NetworkInterfaces))
	for _, n := range s.NetworkInterfaces {
		nics = append(nics, &pb.State_NetworkInterface{Name: n.Name, InSpeed: n.InSpeed, OutSpeed: n.OutSpeed, Available: n.Available, InTransfer: n.InTransfer, OutTransfer: n.OutTransfer, CountersAvailable: n.CountersAvailable, CounterEpoch: n.CounterEpoch})
	}
	return &pb.State{
		NetworkInterfaces:   nics,
		NetworkCounterEpoch: s.NetworkCounterEpoch,
		ConfigIssues:        s.ConfigIssues,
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

type Host struct {
	Platform        string
	PlatformVersion string
	CPU             []string
	MemTotal        uint64
	DiskTotal       uint64
	SwapTotal       uint64
	Arch            string
	Virtualization  string
	BootTime        uint64
	Version         string
	Capabilities    []string
	GPU             []string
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

type GeoIP struct {
	IP          IP     `json:"ip,omitempty"`
	CountryCode string `json:"country_code,omitempty"`
}

type IP struct {
	IPv4Addr string `json:"ipv4_addr,omitempty"`
	IPv6Addr string `json:"ipv6_addr,omitempty"`
}
