import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export type ChartPoint = { month: string; income: number; expenses: number };

const fmt = (n: number, currency: string, compact = false) =>
  new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: Math.abs(n) < 1000 ? 2 : 0,
    ...(compact ? { notation: 'compact' as const } : {}),
  }).format(n || 0);

export function CashflowChart({ data, currency }: { data: ChartPoint[]; currency: string }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 5, right: 6, left: -22, bottom: 0 }}>
        <defs>
          <linearGradient id="incomeFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#548366" stopOpacity={0.19} />
            <stop offset="100%" stopColor="#548366" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="expenseFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#dfa981" stopOpacity={0.2} />
            <stop offset="100%" stopColor="#dfa981" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="#edf0eb" />
        <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: '#9da49b' }} />
        <YAxis
          axisLine={false}
          tickLine={false}
          tick={{ fontSize: 8, fill: '#afb5ac' }}
          tickFormatter={v => fmt(v, currency, true)}
        />
        <Tooltip
          formatter={(v: any) => fmt(Number(v), currency)}
          contentStyle={{ borderRadius: 9, border: '1px solid #e9ece6', fontSize: 10 }}
        />
        <Area dataKey="income" type="monotone" stroke="#48805a" strokeWidth={2} fill="url(#incomeFill)" />
        <Area dataKey="expenses" type="monotone" stroke="#d9a47d" strokeWidth={2} fill="url(#expenseFill)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function SpendingRhythmChart({ data, currency }: { data: ChartPoint[]; currency: string }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data}>
        <CartesianGrid vertical={false} stroke="#edf0eb" />
        <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#9da49b' }} />
        <YAxis
          axisLine={false}
          tickLine={false}
          tick={{ fontSize: 9, fill: '#afb5ac' }}
          tickFormatter={v => fmt(v, currency, true)}
        />
        <Tooltip formatter={(v: any) => fmt(Number(v), currency)} />
        <Area dataKey="expenses" type="monotone" stroke="#d9a47d" fill="#f6e7da" />
      </AreaChart>
    </ResponsiveContainer>
  );
}
