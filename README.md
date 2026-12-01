# STOCHASTIC ELECTRICITY DEMAND SIMULATOR

An academic quantitative research and simulation platform for modelling electricity demand using continuous-time stochastic differential equations, exact Ornstein–Uhlenbeck discretization, Fourier harmonic seasonality, discrete-time Gaussian Maximum Likelihood calibration, chronological out-of-sample validation, and capacity tail-risk analytics.

## Core Mathematical Framework

- **Standard Brownian Motion**: $W(t+\Delta t) = W(t) + \sqrt{\Delta t}\,Z,\quad Z \sim \mathcal{N}(0,1)$
- **Ornstein–Uhlenbeck SDE**: $dX(t) = \theta(\mu - X(t))\,dt + \sigma\,dW(t)$
- **Exact OU Discretization** (with 3rd-order Taylor stabilization as $\theta\Delta t \to 0$):
  $$X(t+\Delta t) = \mu + (X(t)-\mu)e^{-\theta\Delta t} + \sigma\sqrt{\frac{1-e^{-2\theta\Delta t}}{2\theta}}\,Z$$
- **Seasonal Baseline**: $m(t) = L + A\sin\!\left(\frac{2\pi t}{24} + \phi\right) + \sum_k A_k \sin\!\left(\frac{2\pi t}{T_k} + \phi_k\right)$
- **Final Non-Negative Demand**: $D(t) = \max(0, m(t) + X(t))$

## Modules Included

1. **Overview Dashboard** — Unified ensemble KPIs, historical series, prediction intervals, terminal distribution, and risk posture.
2. **Historical Data** — Multi-format ingestion (`CSV`, `XLSX`, `ZIP`) for REWD-P (Pakistan residential + weather), NEECA, and ENTSO-E (6.1.A Total Load), schema detection, deduplication, energy-to-power conversion, and weather correlation.
3. **Mathematical Models** — Interactive SDE equations, $\theta \to 0$ stability inspector, and path component decomposition.
4. **Model Configuration** — Full parameter controls ($L, A, \phi, X(0), \sigma, \theta, \mu, T, \Delta t, N, \text{seed}, C$) and scale presets.
5. **Monte Carlo Simulator** — Reproducible Mulberry32 + Box–Muller path generation (10–25,000 paths), quantile fan charts, and histograms.
6. **Demand Forecasting** — Multi-horizon probabilistic forecasts (24h, 48h, 72h, 7d, custom) with analytical vs. Monte Carlo comparison and CSV/MD/PDF exports.
7. **Risk Analysis** — Shared-ensemble $P(M > C)$ vs. $P(D_t > C)$, Hyndman–Fan Type 7 peak quantiles, conditional Expected Shortfall $\text{ES}_\alpha = \mathbb{E}[M \mid M > Q_\alpha]$, tail excess, duration, MWh energy above capacity, and 5-scenario stress testing.
8. **Parameter Calibration** — Zero-leakage training OLS seasonality + exact conditional Gaussian MLE with Fisher standard errors, likelihood profile, ACF, and Dickey–Fuller suitability test.
9. **Model Validation** — Strict chronological **70% Train / 15% Validation / 15% Test** evaluation computing MAE, RMSE, MAPE, 90%/50% PI coverage, PI width, and lag 1–12 residual autocorrelation against a deterministic seasonal baseline.
10. **Comparative Analysis** — Scale-invariant Z-score and percentage-of-mean comparison between Pakistan (REWD-P kW) and International (ENTSO-E MW) profiles.
11. **Research Reports** — Complete 22-section academic manuscript viewer with CSV, Markdown (`.md`), and multi-figure PDF exports.
12. **Mathematical Documentation** — Formal reference from filtered probability spaces and Itô's Lemma to Monte Carlo convergence.

## Local Development & Build

```bash
npm install
npm run dev      # Starts Vite dev server on http://localhost:3000
npm run lint     # Runs TypeScript verification (tsc --noEmit)
npm run build    # Builds production bundle into dist/
```
