# Model & Dataset (`apps/api/src/categorize.ts`)

## Dataset

Daymark does not ship an external training dataset. Instead, `suggestCategory(description, examples)` uses:

1. **Static Keyword Rules (`RULES`)**: 8 built-in category keyword lists (`Income`, `Transport`, `Food & drink`, `Shopping`, `Bills & utilities`, `Entertainment`, `Health`, `Travel`).
2. **Per-User Historical Examples**: Up to the 500 most recent categorized `Transaction` rows for the authenticated user (`merchant`, `description`, `category.name`), queried at categorization time.

## How the Model Learns & Predicts

1. **Tokenization (`tokenize`)**: NFKD normalization, lowercase alphanumeric tokenization (`[a-z0-9]+`), filtering tokens of length `<= 1` and common stop words (`STOP_WORDS`).
2. **Rule Pass**: If any token matches `RULES`, returns `{ categoryName, method: 'rule', confidence: 1 }`.
3. **Multinomial Naive Bayes Fallback**:
   - Requires at least 4 categorized training examples, at least 2 distinct categories, and at least 1 known vocabulary token in the input.
   - Computes Laplace-smoothed log-priors and log-likelihoods (`+1` smoothing) per category over `${merchant} ${description}`.
   - Converts log-scores via softmax to probabilities and only returns a `history` suggestion when top `confidence >= 0.62` and `margin >= 0.18` over the runner-up; otherwise returns `null`.
