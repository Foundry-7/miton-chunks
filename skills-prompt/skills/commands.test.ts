import { describe, it, expect } from 'vitest';
import { CommandRegistry, createDefaultCommands } from './commands';

describe('CommandRegistry', () => {
  it('register and get a command', () => {
    const registry = new CommandRegistry();
    registry.register({
      name: 'test',
      description: 'Test command',
      systemPrompt: 'Do the test.',
    });
    const cmd = registry.get('test');
    expect(cmd).toBeDefined();
    expect(cmd!.name).toBe('test');
    expect(cmd!.systemPrompt).toBe('Do the test.');
  });

  it('has returns true for registered commands', () => {
    const registry = new CommandRegistry();
    registry.register({
      name: 'exists',
      description: 'Exists',
      systemPrompt: 'Present.',
    });
    expect(registry.has('exists')).toBe(true);
    expect(registry.has('missing')).toBe(false);
  });

  it('unregister removes a command', () => {
    const registry = new CommandRegistry();
    registry.register({
      name: 'remove-me',
      description: 'Temp',
      systemPrompt: 'Temporary.',
    });
    expect(registry.has('remove-me')).toBe(true);
    registry.unregister('remove-me');
    expect(registry.has('remove-me')).toBe(false);
    expect(registry.get('remove-me')).toBeUndefined();
  });

  it('list returns all commands', () => {
    const registry = new CommandRegistry();
    registry.register({ name: 'a', description: 'A', systemPrompt: 'A.' });
    registry.register({ name: 'b', description: 'B', systemPrompt: 'B.' });
    expect(registry.list()).toHaveLength(2);
    expect(registry.size).toBe(2);
  });

  it('overwrites on duplicate name', () => {
    const registry = new CommandRegistry();
    registry.register({ name: 'dup', description: 'First', systemPrompt: 'First.' });
    registry.register({ name: 'dup', description: 'Second', systemPrompt: 'Second.' });
    expect(registry.size).toBe(1);
    expect(registry.get('dup')!.description).toBe('Second');
  });

  it('unregister of non-existent is a no-op', () => {
    const registry = new CommandRegistry();
    expect(() => registry.unregister('nope')).not.toThrow();
    expect(registry.size).toBe(0);
  });
});

describe('createDefaultCommands', () => {
  it('returns a registry with 6 commands', () => {
    const registry = createDefaultCommands();
    expect(registry.size).toBe(6);
  });

  it('includes all expected commands', () => {
    const registry = createDefaultCommands();
    expect(registry.has('goal')).toBe(true);
    expect(registry.has('plan')).toBe(true);
    expect(registry.has('explain')).toBe(true);
    expect(registry.has('summarise')).toBe(true);
    expect(registry.has('translate')).toBe(true);
    expect(registry.has('generate')).toBe(true);
  });

  it('every command has a non-empty systemPrompt', () => {
    const registry = createDefaultCommands();
    for (const cmd of registry.list()) {
      expect(cmd.systemPrompt.length).toBeGreaterThan(0);
    }
  });

  it('every command has a non-empty description', () => {
    const registry = createDefaultCommands();
    for (const cmd of registry.list()) {
      expect(cmd.description.length).toBeGreaterThan(0);
    }
  });

  it('keeps the goal entry discoverable while the host owns execution', () => {
    const registry = createDefaultCommands();
    const goal = registry.get('goal');
    expect(goal?.argumentHint).toBe('<your goal> [--planner <model>] [--executor <model>]');
    expect(goal?.tags).toContain('planning');
    expect(goal?.systemPrompt).toContain('host owns /goal execution');
  });

  it('translate command has argumentHint and utility tag', () => {
    const registry = createDefaultCommands();
    const translate = registry.get('translate')!;
    expect(translate.argumentHint).toBe('<target-language>');
    expect(translate.tags).toContain('utility');
  });
});

describe('CommandRegistry — source awareness', () => {
  it('registers a command with a source', () => {
    const registry = new CommandRegistry();
    registry.register(
      { name: 'test', description: 'Test', systemPrompt: 'Test.' },
      { source: 'plugin', pluginId: 'my-plugin' },
    );
    const source = registry.getSource('test');
    expect(source).toBeDefined();
    expect(source!.source).toBe('plugin');
    expect(source!.pluginId).toBe('my-plugin');
  });

  it('defaults source to user', () => {
    const registry = new CommandRegistry();
    registry.register({ name: 'test', description: 'Test', systemPrompt: 'Test.' });
    expect(registry.getSource('test')!.source).toBe('user');
  });

  it('listBySource filters by source', () => {
    const registry = new CommandRegistry();
    registry.register(
      { name: 'builtin-cmd', description: 'Builtin', systemPrompt: 'Builtin.' },
      { source: 'builtin' },
    );
    registry.register(
      { name: 'user-cmd', description: 'User', systemPrompt: 'User.' },
      { source: 'user' },
    );
    expect(registry.listBySource('builtin')).toHaveLength(1);
    expect(registry.listBySource('user')).toHaveLength(1);
    expect(registry.listBySource('plugin')).toHaveLength(0);
  });

  it('unregister removes source', () => {
    const registry = new CommandRegistry();
    registry.register({ name: 'temp', description: 'Temp', systemPrompt: 'Temp.' });
    registry.unregister('temp');
    expect(registry.getSource('temp')).toBeUndefined();
  });
});

describe('CommandRegistry — enable/disable', () => {
  it('all commands are enabled by default', () => {
    const registry = new CommandRegistry();
    registry.register({ name: 'test', description: 'Test', systemPrompt: 'Test.' });
    expect(registry.isEnabled('test')).toBe(true);
  });

  it('disable and enable a command', () => {
    const registry = new CommandRegistry();
    registry.register({ name: 'test', description: 'Test', systemPrompt: 'Test.' });
    registry.disable('test');
    expect(registry.isEnabled('test')).toBe(false);
    registry.enable('test');
    expect(registry.isEnabled('test')).toBe(true);
  });

  it('isEnabled returns false for missing command', () => {
    const registry = new CommandRegistry();
    expect(registry.isEnabled('nonexistent')).toBe(false);
  });

  it('listEnabled excludes disabled commands', () => {
    const registry = new CommandRegistry();
    registry.register({ name: 'a', description: 'A', systemPrompt: 'A.' });
    registry.register({ name: 'b', description: 'B', systemPrompt: 'B.' });
    expect(registry.listEnabled()).toHaveLength(2);
    registry.disable('b');
    const enabled = registry.listEnabled();
    expect(enabled).toHaveLength(1);
    expect(enabled[0].name).toBe('a');
  });
});
