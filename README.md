# GREP Services

**GREP Services** is a mobile money and agent liquidity platform built for Zimbabwe. It helps customers find nearby mobile money agents based on the services they need and the availability of cash, EcoCash float or physical stock.

Instead of walking from booth to booth looking for an available agent, customers can submit a request and connect with nearby agents before travelling. Agents, in turn, get a workspace to manage their daily operations, including balances, products, inventory, transactions and expenses.

The platform supports **USD and ZiG** and integrates **CAIMEx AI** to assist with customer requests, transaction recording and financial reporting.

---

## Table of Contents

- [What GREP Services Does](#what-grep-services-does)
- [How It Works](#how-it-works)
- [CAIMEx AI Integration](#caimex-ai-integration)
- [Technology Stack](#technology-stack)
- [Database Structure](#database-structure)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [GitHub Codespaces](#github-codespaces)
- [Running Tests](#running-tests)
- [Security](#security)
- [Future Improvements](#future-improvements)

---

## What GREP Services Does

### For Customers

Customers can use GREP Services to:

- **Find nearby agents** offering the service they need.
- Submit requests using a typed location, GPS or an interactive map.
- Request **cash-in, cash-out, airtime, SIM registration, SIM replacement or wholesale airtime**.
- Get matched with up to **three nearby online agents** offering the requested service.
- Receive availability offers or explanations when an agent cannot fulfil a request.
- Get directions to a selected agent and receive request updates.
- Cancel or complete a request.

### For Agents

Agents get a workspace to manage their booth operations, including:

- Agent registration and private-code authentication.
- Booth location and services configuration.
- **USD and ZiG physical cash balances.**
- **EcoCash float management.**
- Product and service pricing.
- Physical stock balances and stock movement history.
- Transaction recording and confirmation.
- Commission, product profit and IMTT tracking.
- Operational expenses and financial reports.
- CAIMEx AI assistance.

---

## How It Works

GREP Services connects customers with nearby agents through a request-and-response process.

1. **Customer submits a request:** The customer selects the service they need and shares their location using GPS, a typed area or a map pin.
2. **Nearby agents are identified:** The application finds suitable online agents offering that service and routes the request to up to three nearby agents.
3. **Agents respond:** Agents provide the amount or stock they can offer, or explain why they cannot fulfil the request.
4. **Customer selects an agent:** The customer chooses an available booth and requests directions.
5. **Agent is notified:** The selected agent receives an update that the customer is on the way.

On the agent side, the workspace brings together the information needed to manage daily booth operations. Product pricing is configured separately from physical stock, while confirmed transactions update the relevant financial and inventory records.

---

## CAIMEx AI Integration

CAIMEx AI is integrated into GREP Services as an operational and financial assistant.

It supports the following workflows:

| Feature | What it does |
|---|---|
| **Request interpretation** | Understands customer requests written in natural language, including supported local-language input. |
| **Availability checks** | Assists in checking cash, EcoCash float, configured services and physical stock. |
| **Transaction recording** | Converts written transaction descriptions into structured entries for agent review. |
| **Financial reporting** | Allows agents to ask questions about their financial history using everyday language. |
| **Expense preparation** | Interprets expense descriptions and prepares entries for confirmation. |

### How AI and Financial Processing Work Together

AI handles language interpretation and prepares information for the agent. Actual financial calculations, stock changes and transaction records are controlled by the backend.

This separation is important:

- AI enquiries do not automatically deduct cash, float or stock.
- Prices and availability are based on the agent's configured records.
- Transactions require review and confirmation before being recorded.
- Expenses are saved only after explicit confirmation.
- Financial calculations are handled by backend logic rather than relying on AI-generated arithmetic.

All AI features use the **CAIMEx API**, with `caimex/auto` as the default model.

**API Base URL:** `https://api.caimex.ai/v1`

**Model:** `caimex/auto`

---

## Technology Stack

| Component | Technology |
|---|---|
| **Backend** | Node.js, Express.js |
| **Frontend** | HTML5, CSS3, JavaScript |
| **Database** | Supabase PostgreSQL |
| **Database client** | `@supabase/supabase-js` |
| **AI integration** | CAIMEx AI API |
| **Maps** | Leaflet, OpenStreetMap |
| **Location services** | Browser Geolocation API |
| **Testing** | Node.js built-in test runner |
| **Development** | GitHub, GitHub Codespaces |

---

## Database Structure

GREP Services uses **Supabase PostgreSQL** to store agent information, customer requests, financial records, products, inventory and transaction history.

### Main Database Tables

| Table | Purpose |
|---|---|
| `agents` | Agent accounts and booth information. |
| `agent_services` | Services offered by each agent. |
| `products_services` | Product and service catalogue, pricing and currencies. |
| `inventory` | Current physical stock balances. |
| `stock_movements` | History of stock received, sales and adjustments. |
| `financial_balances` | Agent cash and EcoCash float balances. |
| `balance_ledger` | Records of financial balance movements. |
| `transactions` | Confirmed transactions. |
| `transaction_items` | Transaction line items and historical price details. |
| `expenses` | Operational expenses. |
| `client_requests` | Customer service requests. |
| `request_updates` | Request progress and status changes. |
| `notifications` | Customer and agent notifications. |

The database schema and setup scripts are maintained in the `supabase/` directory.

### Products and Services

The `products_services` table is the main catalogue for product and service configuration.

It stores information such as:

- Product or service name.
- Product type and reference.
- Currency.
- Unit cost and selling price.
- Description.
- Active or inactive status.

Different products are stored separately. For example, **$1, $5 and $10 airtime denominations** each have their own catalogue entry.

The `agent_pricing` table remains in the schema for compatibility with older application code, while `products_services` serves as the authoritative catalogue.

### Inventory and Stock Movements

Product configuration and physical stock are managed separately.

- `products_services` stores product details and pricing.
- `inventory` stores the current quantity available for each product.
- `stock_movements` records changes to physical stock.

When an agent records newly received stock, the inventory balance is updated and a corresponding movement is recorded.

Each physical product is linked through its `product_id`, allowing different denominations and products to maintain independent balances.

### Financial Records and Transactions

GREP Services handles **USD and ZiG independently** throughout its financial records.

The financial breakdown distinguishes between:

- Agent commission.
- Product profit.
- Customer fees.
- Net agent earnings.
- IMTT, tracked separately from agent profit.

Confirmed transactions retain historical line-item price information. This means changing a catalogue price does not rewrite the prices used in previously recorded transactions.

The backend also validates relevant balances and stock before saving transactions. Idempotency checks help prevent duplicate submissions.

---

## Project Structure

```text
GREP-SERVICES-v8/
│
├── public/
│   └── index.html
│
├── supabase/
│   ├── schema.sql
│   └── reset_and_setup.sql
│
├── tests/
│   └── financial.test.js
│
├── server.js
├── package.json
├── .env.example
└── README.md
```

---

## Getting Started

### Requirements

Before running the application, make sure you have:

- **Node.js** installed.
- **npm** (included with Node.js).
- A Supabase project.
- A CAIMEx API key.
- Git, if you are cloning the repository locally.

### 1. Clone the Repository

```bash
git clone https://github.com/nerveray0-cmd/GREP-SERVICES-v8.git

cd GREP-SERVICES-v8
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a `.env` file in the project root using `.env.example` as a guide.

Add the following configuration:

```env
SUPABASE_URL=your_supabase_project_url
SUPABASE_PUBLISHABLE_KEY=your_supabase_publishable_key
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key

CAIMEX_API_KEY=your_caimex_api_key
CAIMEX_BASE_URL=https://api.caimex.ai/v1
CAIMEX_MODEL=caimex/auto

PORT=3000
```

**Important:**

- Keep `SUPABASE_SERVICE_ROLE_KEY` and `CAIMEX_API_KEY` on the server.
- Never expose private keys in frontend code.
- Never commit your `.env` file to GitHub.
- Use your actual project credentials instead of the example values above.

### 4. Set Up the Database

1. Open your Supabase project.
2. Navigate to the **SQL Editor**.
3. Review `supabase/reset_and_setup.sql` before executing it.
4. Run the script only if you intend to reset the application tables and their existing records.

**Warning:** `reset_and_setup.sql` is a destructive reset script. It removes existing application tables and records covered by the script before creating the new schema.

For schema definitions, indexes and policies, refer to `supabase/schema.sql`.

### 5. Start the Application

```bash
npm start
```

The application uses port `3000` by default, unless another port is configured through the `PORT` environment variable.

Open the application in your browser:

```text
http://localhost:3000
```

---

## GitHub Codespaces

GREP Services can also be developed and tested using GitHub Codespaces.

1. Open the repository on GitHub.
2. Launch a Codespace.
3. Configure the required Codespaces secrets.
4. Open the terminal.
5. Install the dependencies:

   ```bash
   npm install
   ```

6. Start the application:

   ```bash
   npm start
   ```

7. Open the forwarded application port.

The application requires the same Supabase and CAIMEx environment variables when running in Codespaces.

---

## Running Tests

The project includes a test suite for important financial and inventory operations.

Run the following commands from the project root:

**Check server syntax:**

```bash
node --check server.js
```

**Run the financial tests:**

```bash
node --test tests/financial.test.js
```

---

## Security

GREP Services handles financial and location-related information, making access control and data integrity important parts of the application.

The implementation includes:

- **Private-code protection:** Agent private codes are stored as SHA-256 hashes rather than plain text.
- **Timing-safe comparison:** Private-code verification uses `crypto.timingSafeEqual`.
- **Agent access control:** Protected agent endpoints require authentication and enforce agent ownership checks.
- **Database security:** Row Level Security (RLS) policies are defined in the Supabase setup scripts.
- **Server-side secrets:** Sensitive API keys are kept in environment variables.
- **Financial validation:** Balance and inventory updates are validated by the backend.
- **Duplicate transaction protection:** Idempotency checks help prevent repeated transaction submissions.

---

## Future Improvements

There are several areas we would like to develop further:

- **Offline-first support:** Allow requests and transactions to be queued when mobile data connectivity is unreliable.
- **End-of-day reconciliation:** Improve daily financial summaries and reconciliation.
- **Multi-booth management:** Support agents managing multiple booth locations.
- **Operational analytics:** Expand reporting and provide better visibility into booth performance.

---

## Repository

**GitHub:** [GREP Services v8](https://github.com/nerveray0-cmd/GREP-SERVICES-v8)

GREP Services is being developed for the Zimbabwean mobile money and agent services environment, with a focus on making it easier for customers to find available agents and for agents to manage their daily operations.