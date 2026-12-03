export type CategoryExample = { merchant: string; description?: string | null; category: { name: string } | null };
export type CategorySuggestion = { categoryName: string; method: 'rule' | 'history'; confidence: number };

const RULES: Array<{ words: string[]; categoryName: string }> = [
  { words: ['salary','paycheck','payroll','deposit','refund','income'], categoryName: 'Income' },
  { words: ['uber','ola','lyft','taxi','cab','metro','transit','bus','train','fuel','gasoline','parking'], categoryName: 'Transport' },
  { words: ['zomato','swiggy','cafe','coffee','restaurant','food','grocery','groceries','dining','bakery','pizza','takeaway'], categoryName: 'Food & drink' },
  { words: ['amazon','flipkart','shopping','shop','store','retail','clothing','apparel','target','nike'], categoryName: 'Shopping' },
  { words: ['rent','electricity','electric','utility','utilities','internet','broadband','comcast','phone','water','gasbill'], categoryName: 'Bills & utilities' },
  { words: ['netflix','spotify','hulu','cinema','movie','music','gaming','theatre'], categoryName: 'Entertainment' },
  { words: ['pharmacy','medicine','medical','doctor','clinic','hospital','health','gym','fitness'], categoryName: 'Health' },
  { words: ['airbnb','hotel','airline','flight','airfare','amtrak','travel','booking'], categoryName: 'Travel' },
];

const STOP_WORDS = new Set(['the','and','for','from','with','inc','llc','ltd','online','payment','purchase','transaction','card']);
function tokenize(value: string) {
  return value.normalize('NFKD').toLowerCase().match(/[a-z0-9]+/g)?.filter(word => word.length > 1 && !STOP_WORDS.has(word)) || [];
}

export function suggestCategory(description: string, examples: CategoryExample[] = []): CategorySuggestion | null {
  const tokens = new Set(tokenize(description || ''));
  for (const rule of RULES) {
    if (rule.words.some(word => tokens.has(word))) {
      return { categoryName: rule.categoryName, method: 'rule', confidence: 1 };
    }
  }

  // Lightweight user-trained fallback: a multinomial Naive Bayes classifier
  // over the account's previously categorized merchant and description text.
  const training = examples.filter(example => example.category?.name).map(example => ({
    category: example.category!.name,
    words: tokenize(`${example.merchant} ${example.description || ''}`),
  }));
  if (training.length < 4 || !tokens.size) return null;
  const classes = new Map<string, { documents: number; counts: Map<string, number>; total: number }>();
  const vocabulary = new Set<string>();
  for (const row of training) {
    const bucket = classes.get(row.category) || { documents: 0, counts: new Map<string, number>(), total: 0 };
    bucket.documents++;
    for (const word of row.words) {
      vocabulary.add(word);
      bucket.counts.set(word, (bucket.counts.get(word) || 0) + 1);
      bucket.total++;
    }
    classes.set(row.category, bucket);
  }
  const knownTokens = [...tokens].filter(word => vocabulary.has(word));
  if (!knownTokens.length || classes.size < 2) return null;
  const documents = training.length;
  const scores = [...classes.entries()].map(([category, bucket]) => {
    let score = Math.log((bucket.documents + 1) / (documents + classes.size));
    for (const word of knownTokens) score += Math.log(((bucket.counts.get(word) || 0) + 1) / (bucket.total + vocabulary.size));
    return { category, score };
  }).sort((a, b) => b.score - a.score);
  const max = scores[0].score;
  const probabilities = scores.map(item => Math.exp(item.score - max));
  const confidence = probabilities[0] / probabilities.reduce((sum, value) => sum + value, 0);
  const margin = confidence - (probabilities[1] / probabilities.reduce((sum, value) => sum + value, 0));
  if (confidence < 0.62 || margin < 0.18) return null;
  return { categoryName: scores[0].category, method: 'history', confidence: Number(confidence.toFixed(2)) };
}
