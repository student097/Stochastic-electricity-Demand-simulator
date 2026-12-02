# STOCHASTIC ELECTRICITY DEMAND SIMULATOR

An academic quantitative research and simulation platform for modelling electricity demand using continuous-time stochastic differential equations (SDEs), exact Ornstein–Uhlenbeck (OU) discretization, Fourier harmonic seasonality, discrete-time Gaussian Maximum Likelihood Estimation (MLE), chronological out-of-sample validation, and capacity tail-risk analytics.

---

> ### Research-Status Notice
>
> **The application currently operates with illustrative model parameters because no genuine empirical historical dataset has been loaded. Empirical calibration, out-of-sample validation and cross-regional empirical comparison remain pending.**
>
> All default simulations, prediction cones, and risk figures reflect **Category C** simulated scenarios conditional on manual parameters (`DEFAULT_PARAMETERS`). Any bundled synthetic demonstration generator is strictly isolated as **Category B** for pipeline verification and is never presented as genuine **Category A** empirical data.

---

## Academic Motivation

Modern power-system planning and distribution-feeder risk management require quantifying uncertainty around diurnal electricity consumption rather than relying solely on deterministic point forecasts. Individual household feeders (such as Pakistani residential consumers experiencing cooling-driven volatility) and aggregated transmission grids (such as European control areas) exhibit:

1. **Deterministic Periodic Structure** driven by 24-hour human activity cycles, semi-diurnal shoulders, and weekly weekday/weekend regimes.
2. **Mean-Reverting Stochastic Deviations** caused by weather fluctuations, appliance cycling, and unscheduled load shocks that decay over a characteristic half-life rather than drifting unboundedly.
3. **Asymmetric Peak-Capacity Tail Risk**, where exceedance of generation or transformer capacity $C$ depends on path-wise extrema $M = \max_{0 \le t \le T} D(t)$ and upper-tail severity beyond high quantiles.

This application integrates continuous-time stochastic calculus, reproducible Monte Carlo simulation, zero-leakage empirical calibration/validation, and automated 22-section academic reporting inside a unified TypeScript web workbench.

---

## Mathematical Foundations

### 1. Standard Brownian Motion (Wiener Process)
A continuous-time standard Brownian motion $W(t)$ defined on filtered probability space $(\Omega, \mathcal{F}, \{\mathcal{F}_t\}_{t \ge 0}, \mathbb{P})$ satisfies $W(0) = 0$ almost surely and independent stationary Gaussian increments:

$$W(t + \Delta t) - W(t) = \sqrt{\Delta t}\,Z, \qquad Z \sim \mathcal{N}(0, 1)$$

Random shocks are generated deterministically via a 32-bit **Mulberry32** PRNG paired with a **Box–Muller** transform so identical seeds yield bit-for-bit reproducible trajectories.

### 2. Ornstein–Uhlenbeck (OU) Process & Exact Discretization
Deseasonalized demand residuals $X(t) = D(t) - m(t)$ follow the mean-reverting Ornstein–Uhlenbeck SDE:

$$dX(t) = \theta\bigl(\mu - X(t)\bigr)\,dt + \sigma\,dW(t), \qquad \theta \ge 0,\; \sigma \ge 0$$

where $\theta$ ($\text{h}^{-1}$) is the mean-reversion speed (characteristic shock half-life $t_{1/2} = \ln(2)/\theta$), $\mu$ is the long-run equilibrium residual mean, and $\sigma$ ($\text{Load}/\sqrt{\text{h}}$) is diffusion volatility.

Instead of biased Euler–Maruyama stepping, the simulator uses the **exact Gaussian transition kernel** for any time step $\Delta t$:

$$X(t + \Delta t) = \mu + \bigl(X(t) - \mu\bigr)e^{-\theta \Delta t} + \sigma \sqrt{\frac{1 - e^{-2\theta \Delta t}}{2\theta}}\,Z$$

In the Brownian limit ($\theta \Delta t < 10^{-6}$), a 3rd-order Taylor series stabilization prevents $0/0$ singularity:

$$\frac{1 - e^{-2\theta \Delta t}}{2\theta} \approx \Delta t \left(1 - \theta\Delta t + \frac{2}{3}(\theta\Delta t)^2 - \frac{1}{3}(\theta\Delta t)^3\right)$$

**Exact Discrete-Time Conditional MLE** maximizes the Gaussian log-likelihood over training transition pairs $(X_i, X_{i+1}, \Delta t_i)$:

$$\ell(\theta, \mu, \sigma) = -\frac{1}{2}\sum_{i}\left[\ln\bigl(2\pi v_i(\theta,\sigma)\bigr) + \frac{\bigl(X_{i+1} - \mu - (X_i - \mu)e^{-\theta \Delta t_i}\bigr)^2}{v_i(\theta,\sigma)}\right], \quad v_i(\theta,\sigma) = \sigma^2 \frac{1 - e^{-2\theta \Delta t_i}}{2\theta}$$

with Fisher-information standard errors from numerical Hessian inversion and an Augmented Dickey–Fuller suitability check.

### 3. Seasonal Electricity Demand Modelling
The deterministic baseline $m(t)$ captures diurnal and multi-scale periodicity via Ordinary Least Squares (OLS) Fourier harmonics:

$$m(t) = L + A\sin\!\left(\frac{2\pi t}{24} + \phi\right) + \sum_{k} A_k \sin\!\left(\frac{2\pi t}{T_k} + \phi_k\right)$$

supporting primary 24-hour diurnal waves alongside optional 12-hour semi-diurnal and 168-hour weekly harmonics when training spans $\ge 6$ days. Physical non-negativity is enforced at every step:

$$D(t) = \max\bigl(0,\; m(t) + X(t)\bigr)$$

### 4. Monte Carlo Simulation
For $N \in [10, 25{,}000]$ independent paths (presets `1,000`, `5,000`, `10,000`, and custom counts) over horizon $T \in [1, 720]$ hours with step $\Delta t$, one shared `ModelParameters` and `SimulationResult` state governs the **Overview Dashboard**, **Monte Carlo Simulator**, **Risk Analysis**, **Demand Forecasting**, and **Research Reports** so displayed path counts and seeds remain synchronized across the application.

### 5. Forecasting & Risk Analysis
- **Multi-Horizon Probabilistic Forecasting**: Evaluates $24\text{h}$, $48\text{h}$, $72\text{h}$, $7\text{d}$ ($168\text{h}$), or custom horizons with $50\%$ IQR ($P_{25}$–$P_{75}$), $90\%$ ($P_{05}$–$P_{95}$), and $95\%$ ($P_{02.5}$–$P_{97.5}$) empirical prediction cones, peak-timing distributions, and closed-form analytical OU mean/variance comparison.
- **Capacity Tail-Risk Metrics**: Distinguishes horizon peak exceedance $P(M > C)$ (where $M_i = \max_t D_{i,t}$) from individual time-step exceedance $P(D_t > C)$, computes **Hyndman–Fan Type 7** quantiles ($Q_{90}, Q_{95}, Q_{99}$), **upper-tail Expected Shortfall** $\text{ES}_\alpha = \mathbb{E}[M \mid M > Q_\alpha]$, tail excess ($\text{ES}_\alpha - Q_\alpha$), expected exceedance duration (hours), unit-consistent integrated excess energy ($\text{MWh}$), and a 5-regime hypothetical stress matrix.

---

## Application Modules (12-Module Workspace)

1. **Overview Dashboard** — Unified ensemble KPIs, historical demand plot, future trajectories, prediction interval envelope, terminal distribution histogram, and risk summary.
2. **Historical Data** — Multi-format ingestion (`CSV`, `XLSX`, `ZIP`) for REWD-P (Pakistan residential & Multan weather), NEECA, and ENTSO-E (`6.1.A`), raw 20-row inspection, missing/duplicate handling, energy-to-power conversion, resampling, and weather correlation.
3. **Mathematical Models** — Continuous/discrete SDE reference (Models A–E), interactive $\theta \to 0$ and $\Delta t$ stability inspector, and live sample-path decomposition.
4. **Model Configuration** — Parameter controls ($L, A, \phi, X(0), \sigma, \theta, \mu, T, \Delta t, N, \text{seed}, C$), unit selection, and harmonic components.
5. **Monte Carlo Simulator** — Seeded path generator (`1,000` / `5,000` / `10,000` / custom `10–25,000`), `Seed +1` regeneration, fan charts, histograms, and quantile schedule.
6. **Demand Forecasting** — Multi-horizon forecasts, scenario presets, 8 diagnostic charts, comparison tables, and `Forecast CSV`, `Scenario Paths CSV`, `Summary (.md)`, and `PDF` exports.
7. **Risk Analysis** — Shared-ensemble $P(M > C)$, $Q_{90}/Q_{95}/Q_{99}$, $\text{ES}_\alpha$, MWh energy above capacity, diurnal/horizon exceedance heatmap, stress testing, and `.md` export.
8. **Parameter Calibration** — Data verification gate ($\ge 48$ valid observations, Category A guard), training-window OLS + exact OU MLE, Fisher CIs, profile log-likelihood, and ACF/Dickey–Fuller diagnostics.
9. **Model Validation** — Zero-leakage chronological **70% Train / 15% Validation / 15% Test** benchmark against deterministic seasonal baseline $m(t)$ (MAE, RMSE, MAPE, 90%/50% PI coverage, mean PI width, lag 1–12 residual ACF).
10. **Comparative Analysis** — Scale-invariant Z-score and percentage-of-mean comparison between Pakistan (`kW`) and International (`MW`) load profiles with `.md` export.
11. **Research Reports** — Interactive 22-section academic manuscript viewer with provenance tags, `CSV`, `Markdown (.md)`, and canvas-figure-embedded `PDF` downloads.
12. **Mathematical Documentation** — Structured mathematical curriculum from filtered probability spaces and Itô's Lemma to seasonal OU modelling.

---

## Technology Stack

- **Frontend Framework**: React 19 + TypeScript (`tsc --noEmit`)
- **Build & Bundling**: Vite 8 + `@vitejs/plugin-react`
- **Styling**: Tailwind CSS v4 (`@tailwindcss/vite`)
- **Data Visualization**: Recharts
- **File Parsing & Exports**: `xlsx` (Excel), `jszip` (ZIP archives), `jspdf` (PDF generation)
- **Icons**: `lucide-react`

---

## Installation Instructions

### Prerequisites
- **Node.js** `>= 18.x` (tested on Node `v22`) and `npm` (or `bun`).

### Clean Setup
```bash
git clone <YOUR_GITHUB_REPOSITORY_URL>
cd <YOUR_REPOSITORY_FOLDER>
npm install
```

### Environment Variables
No external API keys or backend secrets are required; all stochastic simulation, calibration, validation, and export pipelines run locally in the browser. See `.env.example` for optional development environment flags (`DISABLE_HMR`). Never commit `.env` or `.env.local` files (excluded via `.gitignore`).

---

## Execution Instructions

```bash
# 1. Start the local development server (http://localhost:3000)
npm run dev

# 2. Run strict TypeScript type-checking (noEmit)
npm run lint

# 3. Build the production static bundle into dist/
npm run build

# 4. Preview the production dist/ bundle locally
npm run preview
```

---

## Official Research Dataset Sources

No proprietary or external empirical datasets are bundled or auto-downloaded by this repository. Users supply local `CSV`, `XLSX`, or `ZIP` files obtained from official portals inside **Historical Data**:

- **Pakistan — REWD-P (Multan & Lahore Residential Electricity & Weather Data)**  
  *Residential Energy and Weather Data Pakistan*, published by LUMS Energy Institute (e.g., `House1.csv` – `House20.csv` and Multan meteorological files).
- **Pakistan — NEECA Energy Information House**  
  National Energy Efficiency & Conservation Authority electricity demand analysis tables.
- **International — ENTSO-E Transparency Platform (`6.1.A Actual Total Load`)**  
  European Transmission System Operators hourly/15-min/30-min total load records (`DD.MM.YYYY HH:MM - ...` MTU or ISO format).

---

## Research Limitations

1. **No Empirical Dataset Loaded by Default**: Default workspace state uses illustrative `DEFAULT_PARAMETERS`; empirical calibration, validation, and regional comparison metrics remain pending until genuine Category A data is uploaded.
2. **Univariate OU Residual Structure**: Although the Historical Data module aligns meteorological variables (temperature, humidity, pressure, precipitation) for correlation diagnostics, the continuous-time SDE transition does not yet condition drift or volatility directly on exogenous temperature covariates.
3. **Symmetric Gaussian Innovations Before Clamping**: Conditional shocks $Z \sim \mathcal{N}(0, 1)$ assume Gaussian symmetry prior to non-negative clamping $D(t) = \max(0, m(t) + X(t))$, which may underestimate extreme skewness/heavy tails in individual household feeders.
4. **Static Capacity Threshold**: Risk analytics evaluate load against a fixed user-specified capacity $C$ without modelling stochastic generator forced outages, reserve ramping limits, or transmission network topology.

---

## Deployment Instructions

Because the simulator compiles to a self-contained static React SPA in `dist/`, it can be hosted on any static hosting service or containerized static server:

```bash
npm ci
npm run lint
npm run build
```

Deploy the generated `dist/` directory to:
- **Vercel / Netlify / Cloudflare Pages**: Set Build Command to `npm run build` and Output Directory to `dist`.
- **GitHub Pages**: Build `dist/` via GitHub Actions and publish with `actions/deploy-pages` (adjusting `base` in `vite.config.ts` if hosted under a repository subpath).
- **Local / Self-Hosted Preview**: Run `npm run preview` to serve `dist/` locally.

---

## GitHub Synchronization Guide

If this local workspace is not yet linked to your GitHub repository, synchronize without overwriting existing remote work by running:

```bash
# 1. Initialize Git (if .git does not exist) and stage verified source files
git init
git branch -M main
git add .

# 2. Verify no .env secrets or build artifacts are staged
git status

# 3. Create initial release commit
git commit -m "Release: Stochastic Electricity Demand Simulator"

# 4. Connect your existing or newly created GitHub repository and push
git remote add origin https://github.com/<USERNAME>/<REPO>.git
git push -u origin main
```

If an existing remote repository already contains commits you want to inspect first, run `git fetch origin` and review before merging or pushing.
