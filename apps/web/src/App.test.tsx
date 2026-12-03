import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('App authentication screen', () => {
  beforeEach(() => {
    localStorage.clear();
    globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;
  });
  afterEach(cleanup);

  it('shows account creation when there is no saved session', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toBeRequired();
    expect(screen.getByLabelText('Password')).toHaveAttribute('minlength', '10');
  });

  it('allows switching to sign in', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to Daymark' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
  });

  it('renders overview dashboard and opens Add transaction modal when authenticated', async () => {
    localStorage.setItem('daymark_token', 'test-token');
    const mockResponses: Record<string, unknown> = {
      '/auth/me': { user: { id: 'u1', name: 'Jordan Lee', email: 'jordan@example.com', currency: 'INR' } },
      '/transactions': {
        items: [
          {
            id: 't1',
            merchant: 'Coffee House',
            amount: 240,
            currency: 'INR',
            date: '2026-12-01T00:00:00.000Z',
            categoryId: 'c1',
            category: { id: 'c1', name: 'Food & drink', color: '#6f9a77', icon: 'utensils' },
            note: 'Morning brew',
            source: 'manual',
          },
        ],
        transactions: [
          {
            id: 't1',
            merchant: 'Coffee House',
            amount: 240,
            currency: 'INR',
            date: '2026-12-01T00:00:00.000Z',
            categoryId: 'c1',
            category: { id: 'c1', name: 'Food & drink', color: '#6f9a77', icon: 'utensils' },
            note: 'Morning brew',
            source: 'manual',
          },
        ],
        total: 1,
      },
      '/categories': {
        categories: [{ id: 'c1', name: 'Food & drink', color: '#6f9a77', icon: 'utensils', type: 'EXPENSE' }],
      },
      '/budgets': { budgets: [] },
      '/recurring': { recurring: [] },
      '/reports/summary': {
        from: '2026-12-01',
        to: '2026-12-31',
        currency: 'INR',
        income: 50000,
        expenses: 240,
        monthIncome: 50000,
        monthSpend: 240,
        net: 49760,
        transactionCount: 1,
        categories: [],
        budgetBurn: { budgeted: 0, spent: 240, remaining: -240, percent: 0, categories: [] },
      },
      '/reports/rates': { rates: { INR: 1, USD: 0.012 } },
      '/reports/cashflow': { items: [{ label: 'Dec', income: 50000, expenses: 240 }] },
      '/notifications': { notifications: [], unread: 0 },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      const match = Object.entries(mockResponses).find(([path]) => url.includes(path));
      return new Response(JSON.stringify(match ? match[1] : {}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(<App />);
    expect(await screen.findByText(/Good morning, Jordan/)).toBeInTheDocument();
    expect(screen.getByText('Coffee House')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Add transaction/i }));
    expect(await screen.findByRole('heading', { name: 'Add transaction' })).toBeInTheDocument();
  });
});
