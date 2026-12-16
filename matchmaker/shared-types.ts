// Types extracted Dec 2026 from Miton's @miton/providers so matchmaker stands alone.

export interface LocalModelCandidate {
  /** Adapter-native id, e.g. `llama3.1:8b`. */
  readonly id: string;
  /** Normalised family, e.g. `llama`, `qwen`, `mistral`, `unknown`. */
  readonly family: string;
  /** On-disk / download size in GB. 0 when the adapter did not report it. */
  readonly sizeGB: number;
  /** SPDX-ish licence label, or `unknown` when the family is not in the table. */
  readonly license: string;
  /**
   * Whether the model can call tools.
   *
   * `undefined` means *the adapter did not say* — which is not the same as
   * `false`. Adapters previously hard-coded `true` here, which made the
   * tool-heavy hard rule in `score.ts` unfalsifiable: every model claimed tool
   * support whether or not it had any. Hard rules must not fire on an unknown.
   */
  readonly supportsTools?: boolean;
  /**
   * Capabilities the adapter actually reported. Absent keys are unknown, never
   * denied. Ollama supplies these from `/api/show`; adapters without a
   * capability endpoint leave the whole object undefined.
   */
  readonly capabilities?: ModelCapabilities;
  /** Parameter count as the adapter labels it, e.g. `8.0B`. */
  readonly parameterSize?: string;
  /** Weight quantisation, e.g. `Q4_K_M` — the other half of "which variant". */
  readonly quantisation?: string;
  /** Installed is explicit for library rows; omitted means installed for legacy rows. */
  readonly availability?: LocalModelAvailability;
  /** Short description supplied by an official model library, when available. */
  readonly description?: string;
  /** Public model-card URL supplied by the authoritative adapter/library. */
  readonly detailsUrl?: string;
  /** Adapters that can serve/install this model (>1 after a cross-adapter merge). */
  readonly sources: readonly LocalAdapterKind[];
}

export interface ScoreResult {
  /**
   * Fit in `[0, 1]`. Zero means the model genuinely cannot do the work — it
   * does not fit in memory, or it lacks a capability the workload requires.
   * Never zero merely because an install gate is unmet.
   */
  readonly score: number;
  readonly reasons: readonly string[];
  /** Install-time gates. Empty when the model is ready to pull. */
  readonly blockers: readonly ScoreBlocker[];
}

export type LocalAdapterKind = 'ollama' | 'vllm' | 'llamacpp';

export interface HardwareProfile {
  readonly cpuCores: number;
  readonly deviceMemoryGB: number;
  readonly gpuTier: GpuTier;
  /** Host operating system; absent on old estimated snapshots. */
  readonly operatingSystem?: HostOperatingSystem;
  /** Runtime CPU architecture; absent on old estimated snapshots. */
  readonly cpuArchitecture?: CpuArchitecture;
  /** GPU vendor when the host probe can identify it without guessing. */
  readonly gpuVendor?: GpuVendor;
  /** Approx usable VRAM in GB for a discrete GPU; 0/undefined otherwise. */
  readonly vramGB?: number;
  /**
   * Memory-architecture class for the machine-aware fit budget (ADR-0233 Part
   * B). `undefined` = unclassified → conservative fixed reserve.
   */
  readonly machineClass?: MachineClass;
  /**
   * Free space in GB on the partition that holds local models, measured by the
   * OS (`commands/hardware.rs`). `undefined` means *unmeasured*, never "plenty"
   * — a WebView cannot see free disk, and the browser storage quota is a
   * per-origin cap, not partition space. `checkDiskSpace` callers must treat
   * `undefined` as unverified rather than substituting a default.
   */
  readonly freeDiskGB?: number;
  /** Directory `freeDiskGB` was measured on, for display. */
  readonly diskMeasuredPath?: string;
}
