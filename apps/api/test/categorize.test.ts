import { suggestCategory, type CategoryExample } from '../src/categorize.js';

describe('suggestCategory', () => {
  it('matches deterministic keyword rules first', () => {
    expect(suggestCategory('Uber trip to airport')).toEqual({
      categoryName: 'Transport',
      method: 'rule',
      confidence: 1,
    });
  });

  it('uses per-user history via Naive Bayes when rules do not match', () => {
    const examples: CategoryExample[] = [
      { merchant: 'Blue Bottle', description: 'Morning espresso', category: { name: 'Food & drink' } },
      { merchant: 'Blue Bottle', description: 'Iced latte', category: { name: 'Food & drink' } },
      { merchant: 'Blue Bottle', description: 'Pastry and brew', category: { name: 'Food & drink' } },
      { merchant: 'Corner Hardware', description: 'Paint brush', category: { name: 'Home' } },
      { merchant: 'Corner Hardware', description: 'Wood screws', category: { name: 'Home' } },
    ];

    const suggestion = suggestCategory('Blue Bottle', examples);
    expect(suggestion).not.toBeNull();
    expect(suggestion?.categoryName).toBe('Food & drink');
    expect(suggestion?.method).toBe('history');
    expect(suggestion?.confidence).toBeGreaterThanOrEqual(0.62);
  });

  it('returns null when history is insufficient', () => {
    expect(suggestCategory('Acme Local Services', [])).toBeNull();
  });
});
