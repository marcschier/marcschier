<h1 align="center">📚 Open-source .NET libraries &amp; tools</h1>

<p align="center">
A collection of public, NativeAOT-ready building blocks for modern .NET — secure transport, messaging, IoT connectivity, scalability protocols, consensus, replication, and file access — plus a couple of Model Context Protocol (MCP) servers.
</p>

<p align="center">
  <a href="https://www.nuget.org/profiles/marcschier"><img alt="NuGet packages" src="https://img.shields.io/badge/nuget.org-packages-004880?logo=nuget" /></a>
  <img alt="Target frameworks" src="https://img.shields.io/badge/.NET-netstandard2.0%20%E2%86%92%20net10.0-512BD4?logo=dotnet" />
  <img alt="NativeAOT" src="https://img.shields.io/badge/NativeAOT-ready-success" />
</p>

---

## Agent skills

This repository is also a Copilot CLI plugin marketplace.

| Skill | Purpose |
|---|---|
| [copilot-sessions](skills/copilot-sessions) | Select, reopen, clean up, and transfer local Copilot CLI sessions on Windows |
| [claudism-killer](skills/claudism-killer) | Remove stock AI phrasing while preserving the author's voice and facts |
| [marc-writer](skills/marc-writer) | Write technical documents in Marc Schier's voice |
| [microsoft-writing-style](skills/microsoft-writing-style) | Apply Microsoft Writing Style Guide wording to developer content, reference documentation, and specifications |
| [OPC UA writing style](skills/opc-ua-writing-style) | Match the prose, paragraph rhythm, and punctuation of published OPC UA companion specifications |
| [OPC UA Model Review](skills/opcua-model-review) | Audit companion NodeSets and documents against numbered Part 3 rules and modelling best practices |
| [OPC rule review](skills/opc-rule-review) | Check numbered rules against one, several or all specifications, fix authorized editorial issues and optionally audit models |
| [OPC specification review](skills/opc-spec-review) | Use the rule baseline for composed review, formal style sign-off or fresh-reader comprehension review |
| [Specification comprehension review](skills/spec-duck-review) | Review non-OPC UA specifications sentence by sentence with a fresh reader, an editor, and user-defined prerequisites |
| [xregistry-writing](skills/xregistry-writing) | Write specifications and Primers in the style of upstream xregistry/spec |

Use [Sloptrim for large files](skills/sloptrim-large) for a section-by-section Markdown or plain-text review, with a choice of normal or strict scoring and review-only or in-place fixes. It requires the separately installed [Sloptrim](https://github.com/seyedehsanhadi/sloptrim) plugin and Python 3.

Register the marketplace once, then install the plugins you want:

```powershell
copilot plugin marketplace add marcschier/marcschier
copilot plugin install sloptrim-large@marcschier
copilot plugin install copilot-sessions@marcschier
copilot plugin install claudism-killer@marcschier
copilot plugin install marc-writer@marcschier
copilot plugin install microsoft-writing-style@marcschier
copilot plugin install opc-ua-writing-style@marcschier
copilot plugin install opcua-model-review@marcschier
copilot plugin install opc-rule-review@marcschier
copilot plugin install opc-spec-review@marcschier
copilot plugin install spec-duck-review@marcschier
copilot plugin install xregistry-writing@marcschier
```

Install `opc-rule-review` alongside `opc-spec-review`. See the
[mode migration guide](skills/opc-spec-review#choosing-a-mode) for the former
standalone OPC sign-off and comprehension plugins. Each skill's README also
covers installation as a bare skill from a local clone.

---

## 🤖 MCP servers

[Model Context Protocol](https://modelcontextprotocol.io) servers. These ship as container images and/or .NET tools rather than reusable nuget.org libraries.

### 🏭 [opcuakb-mcp](https://github.com/marcschier/opcuakb-mcp)

An **OPC UA Knowledge Base** MCP server that crawls and indexes the OPC UA specification for retrieval-augmented tooling.

* Distributed as a **GHCR** container image: `docker pull ghcr.io/marcschier/opcua-mcp-server`
* Also published as the `OpcUaKb.McpServer` .NET tool to **GitHub Packages**.

### 🕸️ [netcap-mcp](https://github.com/marcschier/netcap-mcp)

An MCP server that captures network traces (pcap/http) and returns them as **pcap, pcapng, JSON, CSV, or text**.

* The MCP server (`Netcap.Mcp`) is published as a .NET tool to **GitHub Packages**, with a container image built from the in-repo `Dockerfile`.

---

## 📦 NuGet libraries

### 📨 [mqtt-client](https://github.com/marcschier/mqtt-client)

High-performance, low-allocation **MQTT 3.1.1 + 5.0** client for .NET. Channels-style API, NativeAOT-ready.

| Package | Version | Downloads |
|---|---|---|
| [`Mqtt.Client`](https://www.nuget.org/packages/Mqtt.Client) | ![v](https://img.shields.io/nuget/v/Mqtt.Client) | ![dt](https://img.shields.io/nuget/dt/Mqtt.Client) |
| [`Mqtt.Client.Testing`](https://www.nuget.org/packages/Mqtt.Client.Testing) | ![v](https://img.shields.io/nuget/v/Mqtt.Client.Testing) | ![dt](https://img.shields.io/nuget/dt/Mqtt.Client.Testing) |

### 🧬 [crdt](https://github.com/marcschier/crdt)

High-performance, NativeAOT-ready **Conflict-free Replicated Data Types (CRDTs)** for modern .NET — the aggregating stack that ties the transports and consensus together.

| Package | Version | Downloads |
|---|---|---|
| [`Crdt`](https://www.nuget.org/packages/Crdt) | ![v](https://img.shields.io/nuget/v/Crdt) | ![dt](https://img.shields.io/nuget/dt/Crdt) |
| [`Crdt.Consensus`](https://www.nuget.org/packages/Crdt.Consensus) | ![v](https://img.shields.io/nuget/v/Crdt.Consensus) | ![dt](https://img.shields.io/nuget/dt/Crdt.Consensus) |
| [`Crdt.Consensus.Raft`](https://www.nuget.org/packages/Crdt.Consensus.Raft) | ![v](https://img.shields.io/nuget/v/Crdt.Consensus.Raft) | ![dt](https://img.shields.io/nuget/dt/Crdt.Consensus.Raft) |
| [`Crdt.Gc`](https://www.nuget.org/packages/Crdt.Gc) | ![v](https://img.shields.io/nuget/v/Crdt.Gc) | ![dt](https://img.shields.io/nuget/dt/Crdt.Gc) |
| [`Crdt.Transport`](https://www.nuget.org/packages/Crdt.Transport) | ![v](https://img.shields.io/nuget/v/Crdt.Transport) | ![dt](https://img.shields.io/nuget/dt/Crdt.Transport) |
| [`Crdt.Transport.Dtls`](https://www.nuget.org/packages/Crdt.Transport.Dtls) | ![v](https://img.shields.io/nuget/v/Crdt.Transport.Dtls) | ![dt](https://img.shields.io/nuget/dt/Crdt.Transport.Dtls) |
| [`Crdt.Transport.Mqtt`](https://www.nuget.org/packages/Crdt.Transport.Mqtt) | ![v](https://img.shields.io/nuget/v/Crdt.Transport.Mqtt) | ![dt](https://img.shields.io/nuget/dt/Crdt.Transport.Mqtt) |
| [`Crdt.Transport.NanoMsg`](https://www.nuget.org/packages/Crdt.Transport.NanoMsg) | ![v](https://img.shields.io/nuget/v/Crdt.Transport.NanoMsg) | ![dt](https://img.shields.io/nuget/dt/Crdt.Transport.NanoMsg) |
| [`Crdt.Transport.Pgm`](https://www.nuget.org/packages/Crdt.Transport.Pgm) | ![v](https://img.shields.io/nuget/v/Crdt.Transport.Pgm) | ![dt](https://img.shields.io/nuget/dt/Crdt.Transport.Pgm) |

### 🔌 [nanomsg-sharp](https://github.com/marcschier/nanomsg-sharp)

A pure, modern .NET implementation of the **nanomsg and NNG Scalability Protocols (SP)** — wire-compatible with both, with a zero-copy `System.IO.Pipelines` data path.

| Package | Version | Downloads |
|---|---|---|
| [`NanoMsgSharp`](https://www.nuget.org/packages/NanoMsgSharp) | ![v](https://img.shields.io/nuget/v/NanoMsgSharp) | ![dt](https://img.shields.io/nuget/dt/NanoMsgSharp) |
| [`NanoMsgSharp.Dtls`](https://www.nuget.org/packages/NanoMsgSharp.Dtls) | ![v](https://img.shields.io/nuget/v/NanoMsgSharp.Dtls) | ![dt](https://img.shields.io/nuget/dt/NanoMsgSharp.Dtls) |

### 🗳️ [raft-cs](https://github.com/marcschier/raft-cs)

Pure-managed, NativeAOT-ready **Raft consensus** for .NET (modeled on `tikv/raft-rs`) with replaceable storage and transport.

| Package | Version | Downloads |
|---|---|---|
| [`RaftCs`](https://www.nuget.org/packages/RaftCs) | ![v](https://img.shields.io/nuget/v/RaftCs) | ![dt](https://img.shields.io/nuget/dt/RaftCs) |
| [`RaftCs.Transport`](https://www.nuget.org/packages/RaftCs.Transport) | ![v](https://img.shields.io/nuget/v/RaftCs.Transport) | ![dt](https://img.shields.io/nuget/dt/RaftCs.Transport) |
| [`RaftCs.Transport.NanoMsg`](https://www.nuget.org/packages/RaftCs.Transport.NanoMsg) | ![v](https://img.shields.io/nuget/v/RaftCs.Transport.NanoMsg) | ![dt](https://img.shields.io/nuget/dt/RaftCs.Transport.NanoMsg) |
| [`RaftCs.Storage.File`](https://www.nuget.org/packages/RaftCs.Storage.File) | ![v](https://img.shields.io/nuget/v/RaftCs.Storage.File) | ![dt](https://img.shields.io/nuget/dt/RaftCs.Storage.File) |

### 🗂️ [nfs](https://github.com/marcschier/nfs)

A modern, NativeAOT-ready **.NET 10 NFS client &amp; server** library (ONC/RPC + XDR) supporting NFS v2 / v3 / v4.0 / 4.1 / 4.2 — built for protocol compliance and interop.

| Package | Version | Downloads |
|---|---|---|
| [`Nfs`](https://www.nuget.org/packages/Nfs) | ![v](https://img.shields.io/nuget/v/Nfs) | ![dt](https://img.shields.io/nuget/dt/Nfs) |

> ℹ️ `Nfs` is a consolidated umbrella package; the granular `Nfs.*` assemblies are published to GitHub Packages.

### 📡 [pgm](https://github.com/marcschier/pgm)

Pure-managed, NativeAOT-ready **PGM (RFC 3208)** reliable multicast over UDP for modern .NET.

| Package | Version | Downloads |
|---|---|---|
| [`Pgm`](https://www.nuget.org/packages/Pgm) | ![v](https://img.shields.io/nuget/v/Pgm) | ![dt](https://img.shields.io/nuget/dt/Pgm) |

### 🔐 [dtls](https://github.com/marcschier/dtls)

Cross-platform **DTLS 1.0 / 1.2 / 1.3** for .NET using the host OS cryptography — a managed, AOT-friendly 1.3 engine plus native OpenSSL / Schannel / Apple backends.

| Package | Version | Downloads |
|---|---|---|
| [`DtlsSharp`](https://www.nuget.org/packages/DtlsSharp) | ![v](https://img.shields.io/nuget/v/DtlsSharp) | ![dt](https://img.shields.io/nuget/dt/DtlsSharp) |

### 🛰️ [iothubby](https://github.com/marcschier/iothubby)

High-performance, NativeAOT-ready **Azure IoT Hub &amp; IoT Edge** device/module SDK over MQTT (built on `Mqtt.Client`) — telemetry, cloud-to-device, direct methods, device/module twins, edge module routing, and DPS provisioning.

| Package | Version | Downloads |
|---|---|---|
| [`IoTHubby`](https://www.nuget.org/packages/IoTHubby) | ![v](https://img.shields.io/nuget/v/IoTHubby) | ![dt](https://img.shields.io/nuget/dt/IoTHubby) |
| [`IoTHubby.Edge`](https://www.nuget.org/packages/IoTHubby.Edge) | ![v](https://img.shields.io/nuget/v/IoTHubby.Edge) | ![dt](https://img.shields.io/nuget/dt/IoTHubby.Edge) |

### 🧊 [openusd-dotnet](https://github.com/marcschier/openusd-dotnet)

A high-performance, NativeAOT-compatible **.NET data and rendering stack for
[OpenUSD](https://openusd.org/)** — project-owned C ABI, Hydra/Storm, Hydra-fed
D3D12/Vulkan/Metal backends, and an Avalonia viewer.

| Package | Version | Downloads |
|---|---|---|
| [`OpenUsd`](https://www.nuget.org/packages/OpenUsd) | ![v](https://img.shields.io/nuget/vpre/OpenUsd) | ![dt](https://img.shields.io/nuget/dt/OpenUsd) |
| [`OpenUsd.Interop`](https://www.nuget.org/packages/OpenUsd.Interop) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Interop) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Interop) |
| [`OpenUsd.Rendering`](https://www.nuget.org/packages/OpenUsd.Rendering) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Rendering) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Rendering) |
| [`OpenUsd.Rendering.Storm`](https://www.nuget.org/packages/OpenUsd.Rendering.Storm) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Rendering.Storm) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Rendering.Storm) |
| [`OpenUsd.Rendering.Silk`](https://www.nuget.org/packages/OpenUsd.Rendering.Silk) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Rendering.Silk) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Rendering.Silk) |
| [`OpenUsd.Rendering.Silk.D3D12`](https://www.nuget.org/packages/OpenUsd.Rendering.Silk.D3D12) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Rendering.Silk.D3D12) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Rendering.Silk.D3D12) |
| [`OpenUsd.Rendering.Silk.Vulkan`](https://www.nuget.org/packages/OpenUsd.Rendering.Silk.Vulkan) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Rendering.Silk.Vulkan) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Rendering.Silk.Vulkan) |
| [`OpenUsd.Rendering.Silk.Metal`](https://www.nuget.org/packages/OpenUsd.Rendering.Silk.Metal) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Rendering.Silk.Metal) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Rendering.Silk.Metal) |
| [`OpenUsd.Viewer`](https://www.nuget.org/packages/OpenUsd.Viewer) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Viewer) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Viewer) |

Native runtime, paired with a managed package by RID — `Imaging` takes an exact dependency on `Core`:

| Package | Version | Downloads |
|---|---|---|
| [`OpenUsd.Runtime.Core.win-x64`](https://www.nuget.org/packages/OpenUsd.Runtime.Core.win-x64) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Runtime.Core.win-x64) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Runtime.Core.win-x64) |
| [`OpenUsd.Runtime.Core.linux-x64`](https://www.nuget.org/packages/OpenUsd.Runtime.Core.linux-x64) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Runtime.Core.linux-x64) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Runtime.Core.linux-x64) |
| [`OpenUsd.Runtime.Core.osx-arm64`](https://www.nuget.org/packages/OpenUsd.Runtime.Core.osx-arm64) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Runtime.Core.osx-arm64) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Runtime.Core.osx-arm64) |
| [`OpenUsd.Runtime.Imaging.win-x64`](https://www.nuget.org/packages/OpenUsd.Runtime.Imaging.win-x64) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Runtime.Imaging.win-x64) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Runtime.Imaging.win-x64) |
| [`OpenUsd.Runtime.Imaging.linux-x64`](https://www.nuget.org/packages/OpenUsd.Runtime.Imaging.linux-x64) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Runtime.Imaging.linux-x64) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Runtime.Imaging.linux-x64) |
| [`OpenUsd.Runtime.Imaging.osx-arm64`](https://www.nuget.org/packages/OpenUsd.Runtime.Imaging.osx-arm64) | ![v](https://img.shields.io/nuget/vpre/OpenUsd.Runtime.Imaging.osx-arm64) | ![dt](https://img.shields.io/nuget/dt/OpenUsd.Runtime.Imaging.osx-arm64) |

> ℹ️ Data-only consumers pair `OpenUsd` with `OpenUsd.Runtime.Core.<rid>`; rendering consumers add a
> backend and `OpenUsd.Runtime.Imaging.<rid>`. `OpenUsd.Viewer` is an embeddable Avalonia viewer
> library; the standalone desktop shell ships outside NuGet. Published at `0.1.0-alpha` — a
> prerelease, so `dotnet add package` needs `--prerelease`.

### ⚙️ [opc-classic](https://github.com/marcschier/opc-classic)

A cross-platform, NativeAOT-ready **.NET 10 OPC Classic** stack — DA, AE, HDA, Batch, Commands, Complex Data, DX, Security, Discovery, and XML-DA — over a fully managed DCOM/MSRPC transport with self-contained NTLMv2 / Kerberos / SPNEGO authentication. No Windows COM required at runtime.

| Package | Version | Downloads |
|---|---|---|
| [`Opc.Classic`](https://www.nuget.org/packages/Opc.Classic) | ![v](https://img.shields.io/nuget/v/Opc.Classic) | ![dt](https://img.shields.io/nuget/dt/Opc.Classic) |
| [`Opc.Classic.Windows`](https://www.nuget.org/packages/Opc.Classic.Windows) | ![v](https://img.shields.io/nuget/v/Opc.Classic.Windows) | ![dt](https://img.shields.io/nuget/dt/Opc.Classic.Windows) |
| [`Opc.Classic.Generators`](https://www.nuget.org/packages/Opc.Classic.Generators) | ![v](https://img.shields.io/nuget/v/Opc.Classic.Generators) | ![dt](https://img.shields.io/nuget/dt/Opc.Classic.Generators) |
| [`Opc.Classic.MigrationAnalyzer`](https://www.nuget.org/packages/Opc.Classic.MigrationAnalyzer) | ![v](https://img.shields.io/nuget/v/Opc.Classic.MigrationAnalyzer) | ![dt](https://img.shields.io/nuget/dt/Opc.Classic.MigrationAnalyzer) |
| [`Opc.Classic.Mcp`](https://www.nuget.org/packages/Opc.Classic.Mcp) | ![v](https://img.shields.io/nuget/v/Opc.Classic.Mcp) | ![dt](https://img.shields.io/nuget/dt/Opc.Classic.Mcp) |

> ℹ️ `Opc.Classic` is a self-contained SDK meta-package (client + managed server); `Opc.Classic.Windows` adds Windows DCOM server hosting; `Opc.Classic.Generators` / `Opc.Classic.MigrationAnalyzer` are Roslyn source-generator / migration analyzer packages; `Opc.Classic.Mcp` is an MCP server tool. The granular per-spec `Opc.Classic.*` assemblies ship to GitHub Packages.

---

### [xregistry-dotnet](https://github.com/marcschier/xregistry-dotnet)

**In development:** model-driven xRegistry client and ASP.NET Core server
components for **.NET 8 and .NET 10**, with Native AOT qualification for
Windows/Linux x64 and ARM64. Includes non-OPC-UA federation, File, managed Git,
OCI, domain models, and schema validation; the implementation and full
conformance qualification are still in progress.

| Package | Version | Downloads |
|---|---|---|
| [`XRegistry`](https://www.nuget.org/packages/XRegistry) | ![v](https://img.shields.io/nuget/v/XRegistry?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry) |
| [`XRegistry.Client`](https://www.nuget.org/packages/XRegistry.Client) | ![v](https://img.shields.io/nuget/v/XRegistry.Client?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry.Client) |
| [`XRegistry.Server`](https://www.nuget.org/packages/XRegistry.Server) | ![v](https://img.shields.io/nuget/v/XRegistry.Server?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry.Server) |
| [`XRegistry.AspNetCore`](https://www.nuget.org/packages/XRegistry.AspNetCore) | ![v](https://img.shields.io/nuget/v/XRegistry.AspNetCore?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry.AspNetCore) |
| [`XRegistry.Storage.File`](https://www.nuget.org/packages/XRegistry.Storage.File) | ![v](https://img.shields.io/nuget/v/XRegistry.Storage.File?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry.Storage.File) |
| [`XRegistry.Models`](https://www.nuget.org/packages/XRegistry.Models) | ![v](https://img.shields.io/nuget/v/XRegistry.Models?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry.Models) |
| [`XRegistry.Validation`](https://www.nuget.org/packages/XRegistry.Validation) | ![v](https://img.shields.io/nuget/v/XRegistry.Validation?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry.Validation) |
| [`XRegistry.Federation`](https://www.nuget.org/packages/XRegistry.Federation) | ![v](https://img.shields.io/nuget/v/XRegistry.Federation?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry.Federation) |
| [`XRegistry.Bindings.File`](https://www.nuget.org/packages/XRegistry.Bindings.File) | ![v](https://img.shields.io/nuget/v/XRegistry.Bindings.File?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry.Bindings.File) |
| [`XRegistry.Bindings.Git`](https://www.nuget.org/packages/XRegistry.Bindings.Git) | ![v](https://img.shields.io/nuget/v/XRegistry.Bindings.Git?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry.Bindings.Git) |
| [`XRegistry.Bindings.Oci`](https://www.nuget.org/packages/XRegistry.Bindings.Oci) | ![v](https://img.shields.io/nuget/v/XRegistry.Bindings.Oci?include_prereleases) | ![dt](https://img.shields.io/nuget/dt/XRegistry.Bindings.Oci) |

---

## 🧭 Repo dependencies

All cross-repository links are via published NuGet packages (no source coupling), each repo produces a core nuget without any dependencies to other nugets produced from other repositories. Extension libraries pull in nugets from other repositories to extend the functionality of the core nuget:

| Project | Extensions depend on | Via package(s) |
|---|---|---|
| 🧬 **crdt** | raft-cs, nanomsg-sharp, dtls, pgm, mqtt-client | `RaftCs`, `RaftCs.Transport`, `NanoMsgSharp`, `DtlsSharp`, `Pgm`, `Mqtt.Client` |
| 🗳️ **raft-cs** | nanomsg-sharp | `NanoMsgSharp` (`RaftCs.Transport.NanoMsg`) |
| 🔌 **nanomsg-sharp** | dtls | `DtlsSharp` (`NanoMsgSharp.Dtls`) |
| 🛰️ **iothubby** | mqtt-client | `Mqtt.Client` |
| 📨 **mqtt-client** · 📡 **pgm** · 🔐 **dtls** · 🗂️ **nfs** · 🧊 **openusd-dotnet** · ⚙️ **opc-classic** | — | standalone |
| 🏭 **opcuakb-mcp** · 🕸️ **netcap-mcp** | — | standalone |
| **xregistry-dotnet** | — | standalone |

The libraries are layered: lower-level transports and consensus are independent packages that the higher-level **CRDT** stack composes. An arrow **A → B** means *A depends on B* (consumes B's NuGet package).

```mermaid
graph TD
    crdt["🧬 crdt"] -->|RaftCs| raftcs["🗳️ raft-cs"]
    crdt -->|NanoMsgSharp| nanomsg["🔌 nanomsg-sharp"]
    crdt -->|DtlsSharp| dtls["🔐 dtls"]
    crdt -->|Pgm| pgm["📡 pgm"]
    crdt -->|Mqtt.Client| mqtt["📨 mqtt-client"]
    raftcs -->|NanoMsgSharp| nanomsg
    nanomsg -->|DtlsSharp| dtls
    iothubby["🛰️ iothubby"] -->|Mqtt.Client| mqtt

    nfs["🗂️ nfs"]
    openusd["🧊 openusd-dotnet"]
    opcclassic["⚙️ opc-classic"]
    opcuakb["🏭 opcuakb-mcp"]
    netcap["🕸️ netcap-mcp"]
    xregistry["xregistry-dotnet"]

    classDef standalone fill:#f6f8fa,stroke:#999,stroke-dasharray:4 3,color:#333;
    class nfs,openusd,opcclassic,opcuakb,netcap,xregistry standalone;
```

> Dashed nodes (`nfs`, `openusd-dotnet`, `opc-classic`, `opcuakb-mcp`, `netcap-mcp`, `xregistry-dotnet`) are standalone —
> they have no dependencies on the other projects here.
