'use client';

import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_WEIGHTS } from '@/lib/scoring';

interface SimulatedRow {
  id: string;
  name: string;
  brandName: string | null;
  status: string;
  storedScore: number;
  storedTier: string;
  simulatedScore: number;
  simulatedFit: number;
  simulatedTier: string;
  delta: number;
}

export default function WeightSimulatorPage() {
  const [formulationPts, setFormulationPts] = useState(DEFAULT_WEIGHTS.servicePoints.formulation_existing);
  const [packagingPts, setPackagingPts] = useState(DEFAULT_WEIGHTS.servicePoints.packaging_custom);
  const [liveBrandPts, setLiveBrandPts] = useState(DEFAULT_WEIGHTS.brandStagePoints.live);
  const [volumePts, setVolumePts] = useState(DEFAULT_WEIGHTS.volumeInRangePoints);
  const [hotEnter, setHotEnter] = useState(DEFAULT_WEIGHTS.hysteresis.hotEnter);
  const [includeTest, setIncludeTest] = useState(false);
  const [rows, setRows] = useState<SimulatedRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const runSimulation = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/scoring/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          includeTest,
          weights: {
            servicePoints: {
              ...DEFAULT_WEIGHTS.servicePoints,
              formulation_existing: formulationPts,
              packaging_custom: packagingPts,
            },
            brandStagePoints: {
              ...DEFAULT_WEIGHTS.brandStagePoints,
              live: liveBrandPts,
            },
            volumeInRangePoints: volumePts,
            hysteresis: {
              ...DEFAULT_WEIGHTS.hysteresis,
              hotEnter,
            },
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Simulation failed');
      setRows(data.ranked || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Simulation error');
    }
  }, [formulationPts, packagingPts, liveBrandPts, volumePts, hotEnter, includeTest]);

  useEffect(() => {
    runSimulation();
  }, [runSimulation]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Scoring Weight Tuning Simulator</h1>
          <p className="text-sm text-slate-600">
            Adjust fit hypotheses below and watch lead scores, tiers, and rank order update immediately.
            Weights are never auto-tuned by lost reasons—review monthly by hand.
          </p>
        </div>

        <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={includeTest}
            onChange={(e) => setIncludeTest(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-teal-700"
          />
          Include synthetic test data (<code>is_test = true</code>)
        </label>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-4 h-fit">
          <h2 className="text-sm font-semibold text-slate-900">Fit Weight Controls</h2>

          <div>
            <div className="flex justify-between text-xs font-medium text-slate-700">
              <span>Existing Formula Service</span>
              <span className="tabular-nums font-bold">+{formulationPts}</span>
            </div>
            <input
              type="range"
              min={5}
              max={35}
              value={formulationPts}
              onChange={(e) => setFormulationPts(Number(e.target.value))}
              className="w-full mt-1"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-medium text-slate-700">
              <span>Custom Packaging Service</span>
              <span className="tabular-nums font-bold">+{packagingPts}</span>
            </div>
            <input
              type="range"
              min={5}
              max={30}
              value={packagingPts}
              onChange={(e) => setPackagingPts(Number(e.target.value))}
              className="w-full mt-1"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-medium text-slate-700">
              <span>Live Brand Stage</span>
              <span className="tabular-nums font-bold">+{liveBrandPts}</span>
            </div>
            <input
              type="range"
              min={0}
              max={25}
              value={liveBrandPts}
              onChange={(e) => setLiveBrandPts(Number(e.target.value))}
              className="w-full mt-1"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-medium text-slate-700">
              <span>Serviceable Volume Match</span>
              <span className="tabular-nums font-bold">+{volumePts}</span>
            </div>
            <input
              type="range"
              min={0}
              max={20}
              value={volumePts}
              onChange={(e) => setVolumePts(Number(e.target.value))}
              className="w-full mt-1"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-medium text-slate-700">
              <span>Hot Entry Threshold</span>
              <span className="tabular-nums font-bold">{hotEnter}</span>
            </div>
            <input
              type="range"
              min={50}
              max={85}
              value={hotEnter}
              onChange={(e) => setHotEnter(Number(e.target.value))}
              className="w-full mt-1"
            />
          </div>
        </div>

        <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden">
          {error ? (
            <div className="p-4 text-sm text-rose-800 bg-rose-50">{error}</div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Brand / Lead</th>
                  <th className="px-4 py-3">Stored</th>
                  <th className="px-4 py-3">Simulated</th>
                  <th className="px-4 py-3">Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, i) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 tabular-nums font-semibold text-slate-500">#{i + 1}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{r.brandName || r.name}</div>
                      <div className="text-slate-500">{r.name}</div>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {r.storedScore.toFixed(0)} ({r.storedTier})
                    </td>
                    <td className="px-4 py-2.5 tabular-nums font-semibold">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 uppercase mr-1.5 ${
                          r.simulatedTier === 'hot'
                            ? 'bg-rose-100 text-rose-800'
                            : r.simulatedTier === 'warm'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {r.simulatedTier}
                      </span>
                      {r.simulatedScore.toFixed(0)}
                    </td>
                    <td
                      className={`px-4 py-2.5 tabular-nums font-semibold ${
                        r.delta > 0 ? 'text-emerald-700' : r.delta < 0 ? 'text-rose-700' : 'text-slate-400'
                      }`}
                    >
                      {r.delta > 0 ? `+${r.delta}` : r.delta}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
