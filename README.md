# Recipe Getter

A mobile recipe and kitchen inventory management app built with React Native and Expo. Recipe Getter helps users manage their recipes, track available ingredients, and discover meals they can prepare based on their current inventory.

## Features

- **Recipe Management:** Create, edit, search, and organize saved recipes.
- **Ingredient Tracking:** Manage kitchen inventory with quantities and measurement units.
- **Smart Recommendations:** Discover saved recipes based on available ingredients.
- **Meal Planning:** Organize complete meals using multiple dish categories.
- **Cooking & Inventory:** Track ingredient usage when preparing recipes, with support for undoing deductions.
- **Favourites & History:** Save favourite recipes and review previous recommendations.
- **Recipe Photos:** Add personal photos to recipes.
- **Personalized Recommendations:** Improve recommendation rankings based on user feedback.
- **Cloud Synchronization:** Sync user data through Supabase while retaining local-first functionality.

## Recommendation Algorithm

Recipe Getter uses a combination of ingredient matching and machine learning to generate personalized recipe recommendations.

### 1. Ingredient Matching

The recommendation engine compares the ingredients required by saved recipes against the ingredients available in the user's inventory.

Recipes are evaluated based on ingredient availability, allowing the application to identify which dishes can be prepared with the ingredients currently on hand.

### 2. Recipe Ranking

Eligible recipes are evaluated and ranked using recommendation signals. This allows the application to prioritize recipes that better match the user's available ingredients and preferences.

### 3. Personalized Machine Learning

Recipe Getter incorporates a logistic regression model to personalize recommendation rankings using user feedback.

The model learns from interactions with recommendations and uses that information to adjust how future recommendations are ranked.

The model uses the following configuration:

| Parameter | Value |
|---|---:|
| Algorithm | Logistic Regression |
| Learning Rate | 0.2 |
| Training Iterations | 1,000 |
| L2 Regularization | 0.1 |
| Minimum Training Examples | 10 |

L2 regularization helps limit overfitting, while the minimum training-example requirement helps prevent personalization from being applied before sufficient feedback is available.

The result is a recommendation system that combines ingredient availability with learned user preferences rather than relying entirely on fixed rules.

## Tech Stack

| Category | Technologies |
|---|---|
| Mobile | React Native, Expo |
| Language | TypeScript |
| Navigation | Expo Router |
| Local Database | SQLite |
| Backend | Supabase |
| Authentication | Supabase Auth |
| Storage | Supabase Storage |
| Machine Learning | Logistic Regression |
| Testing | Jest, React Native Testing Library |

## Architecture

Recipe Getter uses a local-first architecture.

- SQLite serves as the primary local data store.
- Supabase provides authentication, cloud data synchronization, and photo storage.
- A synchronization queue manages pending changes between local and cloud data.
- The application is designed to remain useful when offline.

## Getting Started

### Prerequisites

- Node.js
- npm
- Expo development environment
- Android Studio (for Android emulator testing)

### Installation

Clone the repository:


## Testing

Run the test suite:

```bash
npm test
```

## Platform Support

- **Android:** APK successfully built and tested on a physical device.
- **iOS:** Requires verification.
- **Web:** Requires verification.

## Project Status

Actively developed. Features and improvements are being added incrementally.

## Author

**Harishan Thilakanathan**
