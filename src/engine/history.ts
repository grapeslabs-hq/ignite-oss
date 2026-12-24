// Historical annual returns for stress tests and the "Historical (resampled)" market model.
//
// Source: Aswath Damodaran, NYU Stern, "Historical Returns on Stocks, Bonds and Bills: United States"
// (https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/histretSP.html), which compiles
//   - S&P 500 total return (includes dividends)
//   - 10-year US Treasury bond total return
//   - US consumer price inflation (CPI-U, from FRED, Federal Reserve Bank of St. Louis)
// Damodaran publishes the data for free use with attribution. Values below are REAL returns, ie
// (1 + nominal) / (1 + inflation) - 1, rounded to 4 decimals, for calendar years 1928-2025.
//
// Caveats shown in the UI: this is one country's history (US), US equities are among the best performers of the
// period, and applying them to a plan in another currency ignores exchange-rate history.

import { t } from '../i18n.ts'

export const HISTORY_FIRST_YEAR = 1928
/** Where the data comes from, in the language in use (call it when shown). */
export const historySource = () => t('history.source')
/** Real total return of US stocks per calendar year, starting 1928. */
export const STOCKS_REAL: number[] = [
  0.4549, -0.0883, -0.2001, -0.3807, 0.0182, 0.4885, -0.0266, 0.4249, 0.3006, -0.3713,
  0.3298, -0.011, -0.1131, -0.2065, 0.093, 0.2147, 0.1636, 0.3284, -0.2248, -0.0334,
  0.0263, 0.2081, 0.2348, 0.1668, 0.1727, -0.0194, 0.5371, 0.321, 0.0433, -0.1298,
  0.4123, 0.1015, -0.0101, 0.2579, -0.1001, 0.2063, 0.153, 0.1028, -0.1298, 0.2015,
  0.0582, -0.136, -0.019, 0.1061, 0.1484, -0.2117, -0.3404, 0.2811, 0.1809, -0.1282,
  -0.023, 0.0461, 0.1708, -0.1251, 0.1598, 0.1787, 0.0211, 0.2643, 0.1721, 0.0132,
  0.116, 0.2564, -0.0864, 0.2636, 0.0446, 0.0703, -0.0131, 0.338, 0.1874, 0.3088,
  0.263, 0.1772, -0.1201, -0.132, -0.2378, 0.2599, 0.0725, 0.0137, 0.1275, 0.0135,
  -0.3661, 0.226, 0.1313, -0.0084, 0.1391, 0.3019, 0.1267, 0.0064, 0.095, 0.1909,
  -0.0602, 0.2828, 0.1644, 0.2002, -0.2301, 0.2197, 0.2137, 0.1459,
]

/** Real total return of 10-year US Treasury bonds per calendar year, starting 1928. */
export const BONDS_REAL: number[] = [
  0.0201, 0.036, 0.1168, 0.0745, 0.2125, 0.0108, 0.0635, 0.0144, 0.0352, -0.0144,
  0.0719, 0.0441, 0.0465, -0.1087, -0.0618, -0.0046, 0.0027, 0.0152, -0.127, -0.0727,
  -0.0101, 0.0688, -0.0519, -0.0594, 0.015, 0.0337, 0.0406, -0.017, -0.0509, 0.0379,
  -0.0379, -0.043, 0.1014, 0.0138, 0.043, 0.0004, 0.0273, -0.0118, -0.0053, -0.0448,
  -0.0138, -0.1056, 0.1059, 0.0631, -0.0057, -0.0464, -0.0921, -0.0312, 0.106, -0.0507,
  -0.0899, -0.1114, -0.1378, -0.0066, 0.2792, -0.0057, 0.0941, 0.2111, 0.2293, -0.09,
  0.0364, 0.1247, 0.0012, 0.1159, 0.0628, 0.1116, -0.1043, 0.2042, -0.0183, 0.081,
  0.131, -0.1065, 0.1283, 0.0396, 0.1244, -0.0148, 0.012, -0.0053, -0.0057, 0.0589,
  0.1999, -0.1347, 0.0686, 0.127, 0.0121, -0.1045, 0.0991, 0.0055, -0.0136, 0.0068,
  -0.0189, 0.0719, 0.0984, -0.107, -0.2281, 0.0051, -0.044, 0.0493,
]

/** US consumer price inflation per calendar year, starting 1928. */
export const INFLATION: number[] = [
  -0.0116, 0.0058, -0.064, -0.0932, -0.1027, 0.0076, 0.0152, 0.0299, 0.0145, 0.0286,
  -0.0278, 0.0, 0.0071, 0.0993, 0.0903, 0.0296, 0.023, 0.0225, 0.1813, 0.0884,
  0.0299, -0.0207, 0.0593, 0.06, 0.0075, 0.0075, -0.0074, 0.0037, 0.0299, 0.029,
  0.0176, 0.0173, 0.0136, 0.0067, 0.0133, 0.0164, 0.0097, 0.0192, 0.0346, 0.0304,
  0.0472, 0.062, 0.0557, 0.0327, 0.0341, 0.0871, 0.1234, 0.0694, 0.0486, 0.067,
  0.0902, 0.1329, 0.1252, 0.0892, 0.0383, 0.0379, 0.0395, 0.038, 0.011, 0.0443,
  0.0442, 0.0465, 0.0611, 0.0306, 0.029, 0.0275, 0.0267, 0.0254, 0.0332, 0.017,
  0.0161, 0.0268, 0.0339, 0.0155, 0.0238, 0.0188, 0.0326, 0.0342, 0.0254, 0.0408,
  0.0009, 0.0272, 0.015, 0.0296, 0.0174, 0.015, 0.0076, 0.0073, 0.0207, 0.0211,
  0.0191, 0.0229, 0.0136, 0.0704, 0.0645, 0.0335, 0.0289, 0.0274,
]

export const HISTORY_YEARS = STOCKS_REAL.length

/** Well-known periods, for labelling starting years. Getters: read when used, in the language in use. */
export const EPISODES: Record<number, string> = {
  get 1929() { return t('history.episode.great_depression') },
  get 1937() { return t('history.episode.recession_1937') },
  get 1966() { return t('history.episode.stagflation') },
  get 1973() { return t('history.episode.oil_shock') },
  get 1981() { return t('history.episode.early_80s') },
  get 2000() { return t('history.episode.dot_com') },
  get 2007() { return t('history.episode.financial_crisis') },
  get 2008() { return t('history.episode.financial_crisis') },
}

/** Stock share when the plan doesn't say: about volatility / 17% (a 100% stock portfolio is roughly 17% volatile), clamped to 0-1. */
export const inferEquityShare = (volatility: number) => Math.min(1, Math.max(0, volatility / 0.17))

/** Real return per historical year for a stocks/bonds mix. */
export const blendedReal = (equityShare: number): number[] => STOCKS_REAL.map((s, i) => equityShare * s + (1 - equityShare) * BONDS_REAL[i])
