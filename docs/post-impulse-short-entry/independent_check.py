"""Independent re-implementation of post-impulse-short-entry 1.0.0 from the written rules.
Reads the raw CSVs and dev.result.json; compares every development event and the primary totals."""
import csv, json, math, sys
from datetime import datetime, timezone

D = sys.argv[1]
M5, M15 = 300_000, 900_000

def load(name, iv):
    rows = list(csv.reader(open(f"{D}/{name}")))[1:]
    t0 = int(rows[0][0]); n = (int(rows[-1][0]) - t0) // iv + 1
    o, h, l, c = ([math.nan] * n for _ in range(4))
    for r in rows:
        if float(r[5]) == 0: continue  # amendment 1
        i = (int(r[0]) - t0) // iv
        o[i], h[i], l[i], c[i] = map(float, r[1:5])
    return t0, o, h, l, c

t5, o5, h5, l5, c5 = load("btcusdt-5m.csv", M5)
t15, o15, h15, l15, c15 = load("btcusdt-15m.csv", M15)
fund = [(int(r[0]) // 60000 * 60000, float(r[1])) for r in list(csv.reader(open(f"{D}/btcusdt-funding.csv")))[1:]]
iso = lambda t: datetime.fromtimestamp(t / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
ms = lambda s: int(datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp() * 1000)
START, SPLIT = ms("2020-01-01T00:00:00Z"), ms("2024-01-01T00:00:00Z")
nan = lambda i: i < 0 or i >= len(o5) or math.isnan(o5[i])
N = len(o5)

def detect(k):
    close = t5 + (k + 1) * M5
    j = (close - M15 - t15) // M15
    if j - 104 < 0: return None
    trs = []
    for i in range(j - 103, j - 7):
        pc = c15[i - 1]
        trs.append(max(h15[i], pc) - min(l15[i], pc))
    atr = sum(trs) / 96
    if math.isnan(atr): return None
    win = range(k - 23, k + 1)
    if any(nan(i) for i in win): return None
    L = min(l5[i] for i in win); iL = min(i for i in win if l5[i] == L)
    H = max(h5[i] for i in range(iL, k + 1)); iH = max(i for i in range(iL, k + 1) if h5[i] == H)
    mv = H - L
    if mv >= 6 * atr and mv / L >= 0.01 and c5[k] >= L + 0.5 * mv: return dict(k=k, atr=atr, L=L, H=H, iH=iH)
    return None

def run(d):
    H, PL, iPL, L, k = d["H"], math.inf, -1, d["L"], d["k"]
    m = d["iH"] + 1
    while True:
        if nan(m): return dict(st="GAP", resume=m)
        if l5[m] < L: return dict(st="RETRACED", resume=m)
        if h5[m] > H: H, PL, iPL = h5[m], math.inf, -1
        elif l5[m] <= PL: PL, iPL = l5[m], m
        if m >= k:
            if iPL >= 0 and m - iPL >= 3 and H - PL >= 0.25 * (H - L): break
            if m >= k + 48: return dict(st="NO_PULLBACK", resume=m)
        m += 1
    mE, zone = m, H - 0.25 * (H - PL)
    ev = dict(st="ARMED", mE=mE, H=H, PL=PL, zone=zone, atr=d["atr"], k=k, sig={}, resume=mE + 108)
    if any(nan(i) for i in range(k - 23, mE + 182)): ev["st"] = "GAP"; return ev
    bd, cpend = -1, False
    for b in range(mE + 1, mE + 109):
        live = b <= mE + 96
        if live and "A" not in ev["sig"] and h5[b] >= zone: ev["sig"]["A"] = b
        if live and bd < 0 and c5[b] < PL: ev["sig"]["B"] = b; bd = b; cpend = True
        elif cpend and b <= bd + 12:
            if c5[b] >= PL: cpend = False
            elif h5[b] >= PL: ev["sig"]["C"] = b; cpend = False
        if c5[b] > H: ev["resume"] = b; break
    return ev

def net(sig, fee=5e-4, slip=2e-4):
    e = sig + 1; x = e + 72
    E, X = o5[e] * (1 - slip), o5[x] * (1 + slip)
    et, xt = t5 + e * M5, t5 + x * M5
    f = sum(r * o5[(t - t5) // M5] / E for t, r in fund if et < t <= xt)
    return (E - X) / E - fee * (1 + X / E) + f

events = []
k = (START - t5) // M5 - 1
while k < N:
    close = t5 + (k + 1) * M5
    if close % M15 == 0 and close >= START:
        d = detect(k)
        if d:
            ev = run(d); ev["detect"] = close; events.append(ev); k = ev["resume"]
    k += 1

dev = [e for e in events if e["st"] == "ARMED" and e["detect"] < SPLIT and t5 + (e["mE"] + 1) * M5 + 181 * M5 < SPLIT]
res = json.load(open(f"{D}/dev.result.json"))
mine = [dict(detect=iso(e["detect"]), arm=iso(t5 + (e["mE"] + 1) * M5), H=e["H"], PL=e["PL"],
             signal={v: iso(t5 + (i + 1) * M5) for v, i in e["sig"].items()}) for e in dev]
theirs = [dict(detect=e["detect"], arm=e["arm"], H=e["H"], PL=e["PL"], signal=e["signal"]) for e in res["events"]]
diff = [(a, b) for a, b in zip(mine, theirs) if a != b]
print("events: python", len(mine), "ts", len(theirs), "mismatched", len(diff) + abs(len(mine) - len(theirs)))
for a, b in diff[:3]: print(" py", a, "\n ts", b)
for v in "ABC":
    tot = sum(net(e["sig"][v]) for e in dev if v in e["sig"])
    print(v, "trades", sum(v in e["sig"] for e in dev), "total% py", round(tot * 100, 6), "ts", round(res["primary"]["variants"][v]["total"] * 100, 6))
END, X0, X1 = ms("2026-12-14T00:00:00Z"), ms("2026-11-28T00:00:00Z"), ms("2026-12-11T00:00:00Z")
def hz(e): return t5 + (e["mE"] + 1) * M5 + 181 * M5
ho = [e for e in events if e["st"] == "ARMED" and e["detect"] >= SPLIT and hz(e) <= END and not (e["detect"] < X1 and hz(e) > X0)]
res = json.load(open(f"{D}/holdout.result.json"))
mine = [dict(detect=iso(e["detect"]), arm=iso(t5 + (e["mE"] + 1) * M5), H=e["H"], PL=e["PL"], signal={v: iso(t5 + (i + 1) * M5) for v, i in e["sig"].items()}) for e in ho]
theirs = [dict(detect=e["detect"], arm=e["arm"], H=e["H"], PL=e["PL"], signal=e["signal"]) for e in res["events"]]
print("holdout events: python", len(mine), "ts", len(theirs), "mismatched", sum(a != b for a, b in zip(mine, theirs)) + abs(len(mine) - len(theirs)))
for v in "ABC":
    tot = sum(net(e["sig"][v]) for e in ho if v in e["sig"])
    print(v, "trades", sum(v in e["sig"] for e in ho), "total% py", round(tot * 100, 6), "ts", round(res["primary"]["variants"][v]["total"] * 100, 6))
