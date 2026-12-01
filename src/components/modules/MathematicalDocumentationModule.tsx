import React, { useState } from 'react';
import { SectionHeader } from '../ScientificUI';

interface DocSection {
  id: string;
  title: string;
  notation: string;
  explanation: string;
  electricityExample: string;
}

const DOC_SECTIONS: DocSection[] = [
  {
    id: 'probability-space',
    title: '01. Probability Space (Ω, F, P)',
    notation: '(Ω, ℱ, {ℱ_t}_{t≥0}, ℙ)',
    explanation:
      'A filtered probability space consists of a sample space Ω of all possible demand trajectories ω, a σ-algebra ℱ of measurable events, a filtration {ℱ_t} representing information accumulated up to hour t, and a probability measure ℙ assigning likelihoods to grid events.',
    electricityExample:
      'The event {ω ∈ Ω : max_{0≤t≤24} D(t, ω) > 560 MW} belongs to ℱ_24, allowing operators to assign an exact probability of feeder overload over the next 24 hours.',
  },
  {
    id: 'brownian-motion',
    title: '02. Standard Brownian Motion (Wiener Process)',
    notation: 'W(0) = 0,  W(t+Δt) − W(t) ~ N(0, Δt),  independent increments',
    explanation:
      'Standard Brownian motion W(t) is a continuous-time Gaussian process with almost surely continuous but nowhere differentiable paths. Increments over disjoint intervals are statistically independent with variance proportional to Δt.',
    electricityExample:
      'Captures infinitesimal unforecasted demand shocks caused by millions of households switching air conditioners, induction loads, or appliances asynchronously.',
  },
  {
    id: 'stochastic-processes',
    title: '03. Stochastic Processes',
    notation: 'X = {X(t, ω) : t ∈ [0, T], ω ∈ Ω}',
    explanation:
      'A stochastic process is an indexed family of random variables defined on a common probability space. For fixed t, X(t, ·) is a random variable; for fixed ω, X(·, ω) is a single sample realization (Monte Carlo path).',
    electricityExample:
      'Hourly grid demand D(t) is a non-stationary stochastic process whose distribution shifts diurnally with human activity and temperature.',
  },
  {
    id: 'sde',
    title: '04. Stochastic Differential Equations (SDEs)',
    notation: 'dX(t) = f(t, X(t)) dt + g(t, X(t)) dW(t)',
    explanation:
      'An SDE decomposes instantaneous change into a deterministic drift coefficient f(t, X)dt governing expected trajectory direction and a stochastic diffusion term g(t, X)dW(t) injecting scaled Wiener noise.',
    electricityExample:
      'In load modelling, drift pulls abnormal demand spikes back toward normal seasonal expectations while diffusion injects weather-driven demand uncertainty.',
  },
  {
    id: 'ito-calculus',
    title: '05. Itô Calculus & Itô’s Lemma',
    notation: 'df(t, X_t) = (∂_t f + f_x μ_t + ½ f_{xx} σ_t²) dt + f_x σ_t dW_t,  (dW_t)² = dt',
    explanation:
      'Because Brownian paths have nonzero quadratic variation (dW_t)² = dt, classical chain rule fails. Itô’s Lemma adds the second-order convexity correction ½ f_{xx} σ² dt when differentiating smooth functions of Itô processes.',
    electricityExample:
      'Applying Itô’s Lemma to Y_t = e^{θt} X_t yields the exact closed-form solution of the Ornstein-Uhlenbeck SDE: X(t) = μ + (X_0 − μ)e^{−θt} + σ ∫_0^t e^{−θ(t−s)} dW_s.',
  },
  {
    id: 'ou-process',
    title: '06. Ornstein-Uhlenbeck (OU) Process',
    notation: 'dX(t) = θ(μ − X(t)) dt + σ dW(t),   θ > 0',
    explanation:
      'The OU process is a continuous-time Gaussian Markov process with an explicit stationary distribution N(μ, σ²/(2θ)). Its exact discrete transition over any step Δt has zero discretization bias compared to naive Euler-Maruyama.',
    electricityExample:
      'Models deseasonalized load residuals X(t) = D(t) − m(t): an afternoon heatwave shock +40 MW decays exponentially back toward equilibrium rather than drifting away forever like pure Brownian motion.',
  },
  {
    id: 'mean-reversion',
    title: '07. Mean Reversion Speed (θ) & Half-Life',
    notation: 't_{1/2} = ln(2) / θ',
    explanation:
      'The parameter θ (units: hour⁻¹) quantifies restoring force strength. Expected deviation decays exponentially as E[X(t)−μ] = (X_0−μ)e^{−θt}, halving every ln(2)/θ hours.',
    electricityExample:
      'If θ = 0.35 h⁻¹, half of an unexpected 50 MW residential demand surge dissipates within 1.98 hours as thermal appliances cycle off.',
  },
  {
    id: 'volatility',
    title: '08. Volatility (σ) & Stationary Variance',
    notation: 'Var_∞(X) = σ² / (2θ),   Cond. Var(Δt) = σ²(1 − e^{−2θΔt}) / (2θ)',
    explanation:
      'Volatility σ (units: Load / √hour) scales instantaneous innovation amplitude. While pure Brownian variance grows linearly without bound (σ²t), OU variance saturates at σ²/(2θ).',
    electricityExample:
      'Individual residential feeders (REWD-P) exhibit higher normalized σ/L than aggregated national transmission grids (ENTSO-E) where independent consumer fluctuations partially cancel out.',
  },
  {
    id: 'monte-carlo',
    title: '09. Monte Carlo Simulation',
    notation: 'E[g(D)] ≈ (1/N) ∑_{i=1}^N g(D^{(i)}),   Std Error = O(1/√N)',
    explanation:
      'By simulating N independent realizations using a seeded PRNG and Box-Muller Gaussian sampling, path-dependent functionals such as peak demand max_t D(t) and exceedance probabilities are estimated non-parametrically.',
    electricityExample:
      'Generating 5,000–10,000 hourly demand paths allows grid planners to measure P(max_t D(t) > 560 MW) directly without assuming peak distribution symmetry.',
  },
  {
    id: 'seasonal-modelling',
    title: '10. Seasonal Electricity Demand Modelling',
    notation: 'm(t) = L + A sin(2πt / 24 + φ),   D(t) = max(0, m(t) + X(t))',
    explanation:
      'Electricity consumption exhibits strong deterministic periodicity (24h diurnal, 168h weekly, 8760h annual). Fitting trigonometric harmonics via Ordinary Least Squares isolates deterministic structure m(t) so the OU process models only stochastic deviations X(t).',
    electricityExample:
      'Separating m(t) from X(t) prevents confusing predictable 19:00 evening lighting/cooling peaks with random stochastic volatility.',
  },
];

export const MathematicalDocumentationModule: React.FC = () => {
  const [selectedId, setSelectedId] = useState<string>(DOC_SECTIONS[0].id);
  const activeSection = DOC_SECTIONS.find((s) => s.id === selectedId) ?? DOC_SECTIONS[0];

  return (
    <div>
      <SectionHeader
        title="Mathematical Documentation"
        subtitle="Rigorous mathematical reference covering measure-theoretic probability, Itô stochastic calculus, Ornstein-Uhlenbeck discretization, and electricity demand applications."
      />

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-3 h-fit">
          <div className="px-2 py-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Topics
          </div>
          <ul className="space-y-1 mt-1">
            {DOC_SECTIONS.map((sec) => (
              <li key={sec.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(sec.id)}
                  className={`w-full text-left px-3 py-2 rounded-md text-xs transition-colors ${
                    sec.id === selectedId
                      ? 'bg-cyan-500/10 text-cyan-300 border border-cyan-500/30 font-medium'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                  }`}
                >
                  {sec.title}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="lg:col-span-3 space-y-6">
          <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-6">
            <h3 className="text-lg font-semibold text-slate-100">{activeSection.title}</h3>
            <div className="mt-4 p-4 bg-[#060A14] border border-slate-800 rounded font-mono text-sm text-cyan-300 overflow-x-auto">
              {activeSection.notation}
            </div>
            <div className="mt-5 space-y-4">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                  Mathematical Definition & Theory
                </h4>
                <p className="text-sm text-slate-200 leading-relaxed">
                  {activeSection.explanation}
                </p>
              </div>
              <div className="pt-4 border-t border-slate-800/80">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-cyan-400 mb-1.5">
                  Practical Electricity Demand Interpretation
                </h4>
                <p className="text-sm text-slate-300 leading-relaxed">
                  {activeSection.electricityExample}
                </p>
              </div>
            </div>
          </div>

          <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
            <h4 className="text-sm font-semibold text-slate-100 mb-3">
              Complete Curriculum Quick Reference
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {DOC_SECTIONS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedId(s.id)}
                  className={`p-3 rounded border text-left transition-colors ${
                    s.id === selectedId
                      ? 'bg-cyan-950/20 border-cyan-600/50'
                      : 'bg-[#060A14] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-medium text-slate-200">{s.title}</div>
                  <div className="text-[11px] font-mono text-slate-400 mt-1 truncate">
                    {s.notation}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
