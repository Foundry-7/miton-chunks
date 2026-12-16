/**
 * Ollama runtime auto-install client (ADR-0245).
 *
 * Thin renderer surface over the three Rust commands — `ollama_status`
 * (reachable / installed-but-stopped / absent), `ollama_launch` (start an
 * installed daemon), and `ollama_install` (download → sha256-verify →
 * install → launch). All network happens in Rust through the egress-ledger
 * path; the WebView never fetches the installer itself.
 */

import { callTauri } from '@/lib/tauriInvoke';

export interface OllamaStatus {
  reachable: boolean;
  installed: boolean;
  version: string | null;
}

export interface OllamaInstallResult {
  installed: boolean;
  launched: boolean;
  version: string | null;
  install_dir: string;
  guided_fallback: boolean;
  message: string;
}

export function getOllamaStatus(): Promise<OllamaStatus | null> {
  return callTauri<OllamaStatus>('ollama_status');
}

export function launchOllama(): Promise<OllamaInstallResult | null> {
  return callTauri<OllamaInstallResult>('ollama_launch');
}

export function installOllama(): Promise<OllamaInstallResult | null> {
  return callTauri<OllamaInstallResult>('ollama_install');
}
