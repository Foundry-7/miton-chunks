import { describe, it, expect, beforeEach } from 'vitest';
import { interpolate } from './interpolate';
import type { NodeOutput } from './schema';

describe('interpolate', () => {
  let outputs: Map<string, NodeOutput>;

  beforeEach(() => {
    outputs = new Map<string, NodeOutput>([
      ['n1', { value: { name: 'Alice', age: 30 }, status: 'ok' }],
      ['n2', { value: 'hello world', status: 'ok' }],
    ]);
  });

  it('should interpolate plain $nodeId.field refs', () => {
    const result = interpolate('Name: $n1.name, Age: $n1.age', outputs);
    expect(result).toBe('Name: Alice, Age: 30');
  });

  it('should interpolate braced ${nodeId.field} refs', () => {
    const result = interpolate('Name: ${n1.name}', outputs);
    expect(result).toBe('Name: Alice');
  });

  it('should interpolate $nodeId._ for the whole value', () => {
    const result = interpolate('Value: $n2._', outputs);
    expect(result).toBe('Value: hello world');
  });

  it('should resolve nested dot paths', () => {
    outputs.set('n3', { value: { user: { email: 'a@b.com' } }, status: 'ok' });
    const result = interpolate('$n3.user.email', outputs);
    expect(result).toBe('a@b.com');
  });

  it('should stringify non-string primitives', () => {
    outputs.set('n4', { value: 42, status: 'ok' });
    const result = interpolate('$n4._', outputs);
    expect(result).toBe('42');
  });

  it('should stringify arrays and objects', () => {
    outputs.set('n5', { value: [1, 2, 3], status: 'ok' });
    const result = interpolate('$n5._', outputs);
    expect(result).toBe('[1,2,3]');
  });

  it('should return [undefined] for missing field paths', () => {
    const result = interpolate('$n1.missing', outputs);
    expect(result).toBe('[undefined]');
  });

  it('should throw for references to nodes not in outputs', () => {
    expect(() => interpolate('$ghost.field', outputs)).toThrow(
      'referenced node "ghost" has no output',
    );
  });

  it('should leave strings without refs unchanged', () => {
    const result = interpolate('no refs here', outputs);
    expect(result).toBe('no refs here');
  });

  it('should handle mixed plain and braced refs', () => {
    const result = interpolate('${n1.name} says $n2._', outputs);
    expect(result).toBe('Alice says hello world');
  });

  it('should resolve $vault.X references when vault is provided', () => {
    const vault = new Map<string, string>([
      ['API_KEY', 'sk-abc123'],
      ['DB_URL', 'postgres://localhost/mydb'],
    ]);
    const result = interpolate('Key: $vault.API_KEY, DB: $vault.DB_URL', outputs, vault);
    expect(result).toBe('Key: sk-abc123, DB: postgres://localhost/mydb');
  });

  it('should resolve ${vault.X} braced vault references', () => {
    const vault = new Map<string, string>([['TOKEN', 'tok-xyz']]);
    const result = interpolate('Token: ${vault.TOKEN}', outputs, vault);
    expect(result).toBe('Token: tok-xyz');
  });

  it('should return [vault:missing] when vault is not provided', () => {
    const result = interpolate('Key: $vault.API_KEY', outputs);
    expect(result).toBe('Key: [vault:missing]');
  });

  it('should return [vault:missing] when key is not in vault', () => {
    const vault = new Map<string, string>([['OTHER', 'val']]);
    const result = interpolate('Key: $vault.MISSING_KEY', outputs, vault);
    expect(result).toBe('Key: [vault:missing]');
  });

  it('should mix vault and node refs in the same template', () => {
    const vault = new Map<string, string>([['TOKEN', 'abc']]);
    const result = interpolate('$n1.name uses $vault.TOKEN', outputs, vault);
    expect(result).toBe('Alice uses abc');
  });
});
