import { useMemo, useState } from 'react';
import { Cpu, Search, Sparkles, ChevronDown, Filter } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { StatCard } from './StatCard';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { ListRow } from '@/components/ui/ListRow';
import { PanelHeader } from '@/components/ui/PanelHeader';
import { InlineMessage } from '@/components/ui/InlineMessage';
import { Card } from '@/components/ui/Card';
import { ModelLogo } from '@/components/ui/ModelLogo';

export type SpecimenTheme = 'daylight' | 'midnight';

interface ModelTile {
  readonly id: string;
  readonly displayName: string;
  readonly provider: string;
  readonly model: string;
  readonly freeTier: boolean;
  readonly isLocal: boolean;
  readonly quality: number;
  readonly reasoning: number;
  readonly speed: number;
  readonly context: string;
  readonly cost: string;
  readonly sampleCostUsd: number | null;
  readonly health: number;
  readonly sampleSize: number;
  readonly region: string;
  readonly status: 'available' | 'cooldown' | 'rate-limit';
  readonly trend7d: number;
}

const MODEL_TILES: readonly ModelTile[] = [
  {
    id: 'anthropic/example/model-69',
    displayName: 'ExampleC ExampleMid 4.5',
    provider: 'anthropic',
    model: 'example/model-69',
    freeTier: false,
    isLocal: false,
    quality: 88,
    reasoning: 92,
    speed: 78,
    context: '200K',
    cost: '$3.00 + $15.00',
    sampleCostUsd: 0.07416,
    health: 96,
    sampleSize: 184,
    region: 'global',
    status: 'available',
    trend7d: -0.4,
  },
  {
    id: 'anthropic/example/model-70',
    displayName: 'ExampleC ExampleMax 4.5',
    provider: 'anthropic',
    model: 'example/model-70',
    freeTier: false,
    isLocal: false,
    quality: 96,
    reasoning: 98,
    speed: 64,
    context: '200K',
    cost: '$15.00 + $75.00',
    sampleCostUsd: 0.3708,
    health: 88,
    sampleSize: 142,
    region: 'global',
    status: 'available',
    trend7d: 0.2,
  },
  {
    id: 'openai/example/model-10',
    displayName: 'example/model-2',
    provider: 'openai',
    model: 'example/model-10',
    freeTier: false,
    isLocal: false,
    quality: 92,
    reasoning: 90,
    speed: 84,
    context: '400K',
    cost: '$5.00 + $20.00',
    sampleCostUsd: 0.103,
    health: 94,
    sampleSize: 96,
    region: 'global',
    status: 'available',
    trend7d: 1.1,
  },
  {
    id: 'google/example/model-5',
    displayName: 'ExampleG 3 Pro',
    provider: 'gemini',
    model: 'example/model-5',
    freeTier: false,
    isLocal: false,
    quality: 86,
    reasoning: 88,
    speed: 90,
    context: '2M',
    cost: '$1.25 + $5.00',
    sampleCostUsd: 0.02575,
    health: 90,
    sampleSize: 64,
    region: 'global',
    status: 'available',
    trend7d: -0.8,
  },
  {
    id: 'deepseek/example/model-35',
    displayName: 'ExampleD V4 Flash',
    provider: 'deepseek',
    model: 'example/model-35',
    freeTier: true,
    isLocal: false,
    quality: 74,
    reasoning: 68,
    speed: 96,
    context: '128K',
    cost: '$0.18 + $0.18',
    sampleCostUsd: 0.0014832,
    health: 88,
    sampleSize: 28,
    region: 'global',
    status: 'available',
    trend7d: 2.4,
  },
  {
    id: 'ollama/llama4-70b',
    displayName: 'ExampleLlama 4 70B',
    provider: 'ollama',
    model: 'llama4-70b',
    freeTier: true,
    isLocal: true,
    quality: 78,
    reasoning: 72,
    speed: 72,
    context: '128K',
    cost: 'Free',
    sampleCostUsd: 0,
    health: 64,
    sampleSize: 18,
    region: 'local',
    status: 'cooldown',
    trend7d: -2.6,
  },
  {
    id: 'openrouter/auto',
    displayName: 'OpenRouter Auto',
    provider: 'openrouter',
    model: 'auto',
    freeTier: false,
    isLocal: false,
    quality: 84,
    reasoning: 84,
    speed: 80,
    context: '200K',
    cost: 'market',
    sampleCostUsd: null,
    health: 92,
    sampleSize: 56,
    region: 'global',
    status: 'rate-limit',
    trend7d: 0.4,
  },
];

export function ModelDashboardSpecimen({ theme: _theme }: { theme: SpecimenTheme }) {
  const [seg, setSeg] = useState<'cards' | 'list' | 'table'>('cards');
  const [filter, setFilter] = useState<'all' | 'free' | 'local'>('all');

  const visible = useMemo(() => {
    if (filter === 'free') return MODEL_TILES.filter((m) => m.freeTier);
    if (filter === 'local') return MODEL_TILES.filter((m) => m.isLocal);
    return MODEL_TILES;
  }, [filter]);

  // Illustrative 4,120 input + output tokens per model; unknown market
  // prices remain unavailable rather than becoming a fabricated zero rate.
  const totalCost = MODEL_TILES.reduce((sum, model) => sum + (model.sampleCostUsd ?? 0), 0);
  const unavailableCosts = MODEL_TILES.filter((model) => model.sampleCostUsd === null).length;
  const avgHealth = Math.round(
    MODEL_TILES.reduce((sum, m) => sum + m.health, 0) / MODEL_TILES.length,
  );
  const available = MODEL_TILES.filter((m) => m.status === 'available').length;
  const recommend = MODEL_TILES.find((m) => m.id === 'anthropic/example/model-69');

  return (
    <main
      className="flex min-h-screen flex-col bg-surface text-text"
      data-testid="model-dashboard-specimen"
    >
      <PageHeader
        title="Model Dashboard"
        subtitle="Models · catalogue + routing health + cost profiles + ranking"
        icon={<Cpu size={20} />}
        actions={
          <>
            <Badge tone="accent" icon={<Sparkles size={12} />}>
              {recommend?.displayName ?? ''} recommended
            </Badge>
            <Button variant="secondary" size="sm">
              <Filter size={14} aria-hidden="true" />
              <span className="ml-1">Filter</span>
            </Button>
          </>
        }
      />

      <div className="px-3 sm:px-6 py-3 flex flex-wrap items-center gap-2">
        <Input placeholder="Search models" aria-label="Search models" className="w-64" />
        <SegmentedControl
          value={seg}
          onChange={(value) => setSeg(value as 'cards' | 'list' | 'table')}
          options={[
            { value: 'cards', label: 'Cards' },
            { value: 'list', label: 'List' },
            { value: 'table', label: 'Rank table' },
          ]}
        />
        <SegmentedControl
          value={filter}
          onChange={(value) => setFilter(value as 'all' | 'free' | 'local')}
          options={[
            { value: 'all', label: 'All' },
            { value: 'free', label: 'Free tier' },
            { value: 'local', label: 'Local' },
          ]}
        />
      </div>

      <div className="px-3 sm:px-6 pb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Tracked models" value={String(MODEL_TILES.length)} />
        <StatCard label="Available" value={`${available}/${MODEL_TILES.length}`} />
        <StatCard label="Avg health" value={`${avgHealth}/100`} />
        <StatCard
          label="Known sample cost"
          value={`$${totalCost.toFixed(2)} · ${unavailableCosts} unavailable`}
        />
      </div>

      <section className="px-3 sm:px-6 pb-6 grid grid-cols-1 lg:grid-cols-3 gap-3">
        {visible.map((model) => (
          <Card key={model.id} role="article" density="compact" testId={`model-card-${model.id}`}>
            <div className="flex flex-col gap-2">
              <header className="flex flex-wrap items-start gap-3">
                <ModelLogo
                  providerId={model.provider}
                  modelId={model.model}
                  displayName={model.displayName}
                  size={32}
                />
                <div className="min-w-0 flex-1">
                  <h2 className="type-section-title text-text break-words">{model.displayName}</h2>
                  <p className="type-micro-metadata text-text-muted truncate">
                    {model.provider}/{model.model}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {model.status === 'available' ? (
                    <Badge tone="success">Available</Badge>
                  ) : model.status === 'cooldown' ? (
                    <Badge tone="warning">Cooldown</Badge>
                  ) : (
                    <Badge tone="danger">Rate-limit</Badge>
                  )}
                  {model.freeTier && <Badge tone="accent">Free</Badge>}
                </div>
              </header>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                <Data label="Quality" value={String(model.quality)} />
                <Data label="Reasoning" value={String(model.reasoning)} />
                <Data label="Speed" value={String(model.speed)} />
                <Data label="Health" value={`${model.health}/100`} />
                <Data label="Context" value={model.context} />
                <Data label="Cost/M" value={model.cost} />
              </dl>
              <div className="flex items-center justify-between">
                <span className="type-micro-metadata text-text-muted">7-day trend</span>
                <span
                  className={
                    model.trend7d >= 0
                      ? 'type-numeric-metadata text-success'
                      : 'type-numeric-metadata text-danger'
                  }
                >
                  {model.trend7d >= 0 ? '+' : ''}
                  {model.trend7d.toFixed(1)}
                </span>
              </div>
              <footer className="flex items-center justify-between border-t border-border-subtle pt-2 type-micro-metadata text-text-muted">
                <span>{model.region}</span>
                <span className="tabular-nums">{model.sampleSize} calls</span>
              </footer>
            </div>
          </Card>
        ))}
      </section>

      <section className="px-3 sm:px-6 pb-6 grid grid-cols-1 lg:grid-cols-[1fr_20rem] gap-3">
        <Card density="flush" className="overflow-hidden">
          <PanelHeader title="Rank table — by overall quality" />
          <ol>
            {[...visible]
              .sort((a, b) => b.quality - a.quality)
              .slice(0, 5)
              .map((model, idx) => (
                <li key={model.id} className="border-t border-border-subtle first:border-t-0">
                  <ListRow
                    title={`${idx + 1}. ${model.displayName}`}
                    subtitle={`${model.provider}/${model.model} · ${model.context} context`}
                    leading={
                      <ModelLogo
                        providerId={model.provider}
                        modelId={model.model}
                        displayName={model.displayName}
                        size={20}
                      />
                    }
                    trailing={
                      <span className="flex items-center gap-3 type-numeric-metadata text-text">
                        <span>
                          <span className="block type-micro-metadata text-text-muted">Quality</span>
                          <span className="type-numeric-metadata">{model.quality}</span>
                        </span>
                        <span>
                          <span className="block type-micro-metadata text-text-muted">Health</span>
                          <span className="type-numeric-metadata">{model.health}</span>
                        </span>
                        <span>
                          <span className="block type-micro-metadata text-text-muted">Cost</span>
                          <span className="type-numeric-metadata">{model.cost.split(' ')[0]}</span>
                        </span>
                      </span>
                    }
                  />
                </li>
              ))}
          </ol>
        </Card>
        <Card density="compact">
          <PanelHeader title="Routing notes" />
          <div className="px-1 py-2 space-y-3 type-secondary-body">
            <InlineMessage
              tone="info"
              message="Health weighted against sessions"
              description="Miton downshifts models below the configured health tier. The 7-day delta tracks API provider outage patterns."
            />
            <ul className="space-y-1.5">
              <li className="rounded-control bg-surface-overlay px-2 py-1.5">
                <span className="type-dense-label text-text">ExampleLlama 4 70B</span>{' '}
                <span className="text-text-muted">
                  — cooldown (provider offline). Routing falls through to example/model-35.
                </span>
              </li>
              <li className="rounded-control bg-surface-overlay px-2 py-1.5">
                <span className="type-dense-label text-text">ExampleD V4 Flash</span>{' '}
                <span className="text-text-muted">
                  — 28% of recent routes. Cheap, fast, free-tier.
                </span>
              </li>
              <li className="rounded-control bg-surface-overlay px-2 py-1.5">
                <span className="type-dense-label text-text">example/model-2</span>{' '}
                <span className="text-text-muted">
                  — peaked health (+1.1) over the past 7 days.
                </span>
              </li>
            </ul>
            <Button size="sm" variant="secondary">
              <ChevronDown size={14} aria-hidden="true" />
              <span className="ml-1">Open routing log</span>
            </Button>
          </div>
        </Card>
      </section>
      <p className="px-3 sm:px-6 pb-6 type-secondary-body text-text-muted inline-flex items-center gap-1.5">
        <Search size={11} /> Specimen composes StatCard + ListRow + ProviderLogo + SegmentedControl
        — one stores-backed source (useCostStore) feeds every counter.
      </p>
    </main>
  );
}

function Data({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dt className="type-micro-metadata text-text-muted">{label}</dt>
      <dd className="type-numeric-metadata text-text">{value}</dd>
    </div>
  );
}
