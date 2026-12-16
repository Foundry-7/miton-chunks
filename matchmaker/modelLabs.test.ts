import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { labForFamily, labForPublisher, formatModelVariant } from './modelLabs';

describe('labForFamily', () => {
  it('attributes the common local families', () => {
    expect(labForFamily('llama')?.name).toBe('Meta');
    expect(labForFamily('qwen')?.name).toBe('Alibaba');
    expect(labForFamily('deepseek')?.name).toBe('DeepSeek');
    expect(labForFamily('mistral')?.name).toBe('Mistral AI');
    expect(labForFamily('gemma')?.name).toBe('Google');
    expect(labForFamily('phi')?.name).toBe('Microsoft');
  });

  it('prefers the longest matching prefix', () => {
    // `qwen2.5-coder` must resolve via `qwen2`, not stop at `qwen`.
    expect(labForFamily('qwen2.5-coder')?.name).toBe('Alibaba');
    expect(labForFamily('deepseek')?.name).toBe('DeepSeek');
  });

  it('attributes a newer generation it has never seen', () => {
    expect(labForFamily('llama4')?.name).toBe('Meta');
    expect(labForFamily('gemma3')?.name).toBe('Google');
  });

  it('requires a boundary so it cannot claim an unrelated family', () => {
    // `phind` is not a Microsoft model; a bare substring match would say it is.
    expect(labForFamily('phind')).toBeNull();
    expect(labForFamily('gemmalike')).toBeNull();
  });

  it('returns null for unknown and empty families rather than guessing', () => {
    expect(labForFamily('unknown')).toBeNull();
    expect(labForFamily('')).toBeNull();
    expect(labForFamily('   ')).toBeNull();
  });

  it('only names a logo id that is actually vendored', () => {
    // A logoId with no asset would render a broken or wrong mark next to a
    // provenance decision.
    const families = [
      'llama',
      'qwen',
      'deepseek',
      'mistral',
      'gemma',
      'command',
      'nemotron',
      'smollm',
      'starcoder',
    ];
    for (const family of families) {
      const logoId = labForFamily(family)?.logoId;
      if (logoId === undefined) continue;
      const asset = join(process.cwd(), 'public', 'provider-logos', 'labs', `${logoId}.svg`);
      expect(existsSync(asset), `${family} → ${logoId}.svg missing`).toBe(true);
    }
  });

  it('omits a logo id where no lab mark is vendored', () => {
    // Microsoft/IBM/AI2 have no mark; substituting `azure` for Phi would be wrong.
    expect(labForFamily('phi')?.logoId).toBeUndefined();
    expect(labForFamily('granite')?.logoId).toBeUndefined();
  });
});

describe('labForPublisher', () => {
  it('resolves publisher ids used by models.dev model records', () => {
    expect(labForPublisher('ibm')?.name).toBe('IBM');
    expect(labForPublisher('meta-llama')?.name).toBe('Meta');
    expect(labForPublisher('Qwen')?.name).toBe('Alibaba');
  });

  it('does not guess an unknown publisher', () => {
    expect(labForPublisher('some-gateway')).toBeNull();
  });
});

describe('formatModelVariant', () => {
  it('combines parameter size, quantisation and on-disk size', () => {
    expect(formatModelVariant({ parameterSize: '8B', quantisation: 'Q4_K_M', sizeGB: 4.8 })).toBe(
      '8B · Q4_K_M · 4.8 GB',
    );
  });

  it('falls back to size alone when the adapter reported no variant detail', () => {
    expect(formatModelVariant({ sizeGB: 4.8 })).toBe('4.8 GB');
  });

  it('returns null when nothing is known instead of an empty separator', () => {
    expect(formatModelVariant({ sizeGB: 0 })).toBeNull();
  });

  it('drops empty strings rather than rendering a dangling separator', () => {
    expect(formatModelVariant({ parameterSize: '', quantisation: '', sizeGB: 4.8 })).toBe('4.8 GB');
  });
});
