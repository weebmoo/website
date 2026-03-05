# SMM Panel (Node.js + MySQL)

A complete, dark-mode SMM panel website where users can register, add funds, order social media services, and track orders. Services and orders are integrated with an external provider API (configured by default for `https://yoxok.com/api/v2`).

## Features

- User registration/login/logout + password reset token flow
- User dashboard with balance and recent orders
- Service catalog loaded from provider API
- New order creation (with min/max checks and balance deduction)
- Order history and status tracking
- Add funds page (PayPal/Crypto/manual ready, webhook integration point)
- Admin dashboard:
  - Manage users and balances
  - Sync services from provider API
  - Set custom selling price (markup)
  - View/cancel orders
  - View API logs
- Security basics:
  - Helmet headers
  - Rate limiting (auth + order submission)
  - Simple captcha on registration
  - Input validation (`express-validator`)
  - API keys stored in environment variables

## Tech stack

- Backend: Node.js + Express
- Database: MySQL
- Frontend: EJS templates + Bootstrap 5 + custom dark CSS

## Installation

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create database/tables:
   ```bash
   mysql -u root -p < sql/schema.sql
   ```
3. Configure environment:
   ```bash
   cp .env.example .env
   ```
   Then edit `.env` (DB credentials + provider API key).
4. Start app:
   ```bash
   npm run start
   ```
5. Open:
   - `http://localhost:3000`

Default admin:
- Email: `admin@example.com`
- Password: `admin123`

## Provider API Integration

Configured provider requests use standard SMM API actions:
- `action=services` to fetch/update service list
- `action=add` to submit orders
- `action=status` to refresh status

Sync services in admin panel via **Manage Services → Sync from API**.

## Automatic status updates (cron)

Run periodically (e.g. every minute):
```bash
node src/jobs/updateOrderStatuses.js
```

## Payment gateway integration notes

The Add Funds page currently creates a pending payment record. For automatic balance updates, connect your PayPal/crypto webhook to:
- Verify payment
- Mark `payments.status = 'Paid'`
- Increase `users.balance`

## Optional future modules

- Multi-language support
- Telegram notifications
- Advanced analytics dashboard
- Affiliate/referral system
- Multiple provider keys by category

