import 'dotenv/config';
import cron from 'node-cron';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const fallbackRates: Record<string, number> = { USD: 1, EUR: 0.92, GBP: 0.79, INR: 83.5, CAD: 1.36, AUD: 1.52, JPY: 149 };
let cachedRates: { base: string; rates: Record<string, number>; at: number } | null = null;

async function ratesFor(base: string) {
  if (cachedRates?.base === base && Date.now() - cachedRates.at < 60 * 60 * 1000) return cachedRates.rates;
  let rates = Object.fromEntries(Object.entries(fallbackRates).map(([code, usd]) => [code, usd / (fallbackRates[base] || 1)]));
  const key = process.env.EXCHANGE_RATE_API_KEY;
  if (key) {
    try {
      const response = await fetch(`https://v6.exchangerate-api.com/v6/${key}/latest/${encodeURIComponent(base)}`, { signal: AbortSignal.timeout(4500) });
      const data = await response.json() as { conversion_rates?: Record<string, number> };
      if (response.ok && data.conversion_rates) rates = data.conversion_rates;
    } catch (error) {
      console.warn('Live FX lookup failed; using fallback rates.', error);
    }
  }
  cachedRates = { base, rates, at: Date.now() };
  return rates;
}

async function amountInBase(amount: number, currency: string, base: string) {
  if (currency === base) return Number(amount.toFixed(2));
  const rates = await ratesFor(base);
  return Number((amount / (rates[currency] || 1)).toFixed(2));
}

function advance(date: Date, frequency: string) {
  const next = new Date(date);
  if (frequency === 'weekly') next.setDate(next.getDate() + 7);
  else {
    const monthStep = frequency === 'yearly' ? 12 : 1;
    const originalDay = next.getDate();
    next.setDate(1);
    next.setMonth(next.getMonth() + monthStep);
    const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    next.setDate(Math.min(originalDay, lastDay));
  }
  return next;
}

async function processRecurring(now = new Date()) {
  const dueRules = await prisma.recurringRule.findMany({ where: { active: true, nextRun: { lte: now } }, orderBy: { nextRun: 'asc' } });
  let created = 0;
  for (const candidate of dueRules) {
    const rule = await prisma.recurringRule.findUnique({ where: { id: candidate.id } });
    if (!rule?.active || rule.nextRun > now) continue;
    let occurrence = new Date(rule.nextRun);
    const occurrences: Date[] = [];
    while (occurrence <= now && occurrences.length < 120) {
      occurrences.push(new Date(occurrence));
      occurrence = advance(occurrence, rule.frequency);
    }
    if (!occurrences.length) continue;
    const user = await prisma.user.findUnique({ where: { id: rule.userId }, select: { currency: true } });
    if (!user) continue;
    const amountBase = await amountInBase(Number(rule.amount), rule.currency, user.currency);
    const result = await prisma.$transaction(async (tx) => {
      const claimed = await tx.recurringRule.updateMany({
        where: { id: rule.id, active: true, nextRun: rule.nextRun },
        data: { nextRun: occurrence }
      });
      if (!claimed.count) return 0;
      await tx.transaction.createMany({ data: occurrences.map(date => ({
        merchant: rule.merchant,
        description: rule.description || rule.merchant,
        amount: Number(rule.amount),
        currency: rule.currency,
        amountBase,
        baseCurrency: user.currency,
        date,
        source: 'manual',
        recurringId: rule.id,
        categoryId: rule.categoryId,
        userId: rule.userId
      })) });
      return occurrences.length;
    });
    created += result;
  }
  return created;
}

async function createBudgetNotifications(now = new Date()) {
  const budgets = await prisma.budget.findMany({ where: { startOn: { lte: now } }, include: { user: { select: { currency: true } }, category: { select: { name: true } } } });
  let notified = 0;
  for (const budget of budgets) {
    const end = new Date(budget.startOn);
    if (budget.period === 'weekly') end.setDate(end.getDate() + 7);
    else end.setMonth(end.getMonth() + 1);
    if (end <= now) continue;
    const expenses = await prisma.transaction.findMany({
      where: { userId: budget.userId, amountBase: { gt: 0 }, date: { gte: budget.startOn, lt: end }, ...(budget.categoryId ? { categoryId: budget.categoryId } : {}) },
      select: { amountBase: true }
    });
    const spent = expenses.reduce((sum, expense) => sum + Number(expense.amountBase), 0);
    const limit = await amountInBase(Number(budget.amount), budget.currency, budget.user.currency);
    if (!limit || spent / limit <= 0.8) continue;
    const period = budget.startOn.toISOString().slice(0, 10);
    const category = budget.category?.name || 'Overall';
    const result = await prisma.notification.createMany({
      data: [{
        key: `budget:${budget.id}:${period}`,
        type: 'budget_threshold',
        title: `${category} budget is over 80%`,
        message: `You have used ${Math.round(spent / limit * 100)}% of your ${category.toLowerCase()} budget.`,
        userId: budget.userId
      }],
      skipDuplicates: true
    });
    notified += result.count;
  }
  return notified;
}

async function runDailyJobs() {
  const [created, notified] = await Promise.all([processRecurring(), createBudgetNotifications()]);
  console.log(`Daily jobs complete: ${created} recurring transaction(s), ${notified} budget notification(s).`);
}

async function start() {
  await runDailyJobs();
  cron.schedule('0 6 * * *', () => {
    void runDailyJobs().catch(error => console.error('Daily job failed.', error));
  }, { timezone: process.env.WORKER_TIMEZONE || 'Asia/Kolkata' });
  console.log(`Recurring and budget worker scheduled for 06:00 ${process.env.WORKER_TIMEZONE || 'Asia/Kolkata'}.`);
}

void start().catch(error => {
  console.error('Worker failed to start.', error);
  process.exitCode = 1;
}).finally(async () => {
  // Keep the Prisma client open while the cron scheduler is active.
  if (process.exitCode) await prisma.$disconnect();
});

process.on('SIGINT', () => { void prisma.$disconnect().finally(() => process.exit(0)); });
process.on('SIGTERM', () => { void prisma.$disconnect().finally(() => process.exit(0)); });
