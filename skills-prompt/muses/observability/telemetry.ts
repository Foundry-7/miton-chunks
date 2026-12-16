/**
 * Muses — telemetry sinks.
 *
 * Two built-in sinks: a no-op (used in tests) and an in-memory one (used
 * in the desktop app). The desktop host also wires events into the local
 * counters in `usageStore`. No network egress lives here; that's the
 * host's responsibility.
 *
 * Per ADR-0049 §"Prompt usage telemetry" (C — anonymised stream) — the
 * sink only emits; a separate opt-in endpoint integration lives in
 * `apps/desktop/src/lib/musesTelemetry.ts` and is gated by Settings →
 * Privacy → "Share anonymised prompt-usage stats" (v1.1).
 */

import type { PromptTelemetryEvent, TelemetrySink } from '../types';

export class NullTelemetrySink implements TelemetrySink {
  public record(_event: PromptTelemetryEvent): void {
    // intentionally a no-op
  }
}

export class InMemoryTelemetrySink implements TelemetrySink {
  private readonly events: PromptTelemetryEvent[] = [];
  public record(event: PromptTelemetryEvent): void {
    this.events.push(event);
  }
  public snapshot(): ReadonlyArray<PromptTelemetryEvent> {
    return this.events.slice();
  }
  public clear(): void {
    this.events.length = 0;
  }
  public countByType(): Readonly<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const e of this.events) {
      out[e.type] = (out[e.type] ?? 0) + 1;
    }
    return out;
  }
}
