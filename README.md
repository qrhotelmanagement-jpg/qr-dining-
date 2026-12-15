# qr-dine

QR-based restaurant table ordering, live kitchen display queue, take-away counter POS, cashier billing, and analytics suite built with **React**, **Vite**, **TypeScript**, **Express**, **Socket.IO**, **Supabase (PostgreSQL)**, and **Gemini AI**.

## Key Features

- **Customer QR Dining Menu (`/table/:tableCode`)**: Mobile-friendly bilingual (English / Tamil) menu with dish photography, category filtering, popular picks, cart tray, customer name & phone capture, and live order tracking.
- **Orders & Kitchen Display (`/admin/orders`, `/admin/kitchen`)**: Real-time incoming order alerts with audio chime, order approval/rejection, and live preparation status updates via Socket.IO (with automatic polling fallback on serverless deployments).
- **Take Away Counter POS (`/admin/takeaway`)**: Fast counter ordering for walk-in parcel customers with instant Cash/UPI payment settlement and 80mm thermal / A4 PDF invoice printing.
- **Cashier & Payments (`/admin/cashier`, `/admin/payments`, `/admin/history`)**: Table bill consolidation, GST calculation, Cash/UPI settlement, payment tracking, refunds, and searchable order archives.
- **Menu, Categories & Dish Availability (`/admin/menu`, `/admin/categories`, `/admin/stock`)**: Manage bilingual dishes, pricing, preparation times, and real-time **dish availability control** (toggle dishes between Available and Unavailable across QR menus and Take Away; this module controls menu item availability only and is not a full inventory system).
- **Tables & QR Studio (`/admin/tables`, `/admin/qr`)**: Configure dining tables, track occupancy, and generate printable table QR standees.
- **Sales Reports & Gemini AI Insights (`/admin/reports`)**: Revenue trends, Cash vs. UPI split, best/least-selling dishes, CSV/PDF exports, and AI-powered revenue forecasting via `gemini-4-hydrogen`.

## Tech Stack

- **Frontend**: React 19, Vite, TypeScript, Tailwind CSS, Lucide Icons, Chart.js, jsPDF
- **Backend**: Node.js, Express, Socket.IO, JWT Authentication, Zod Validation
- **Database**: Supabase (PostgreSQL) via `@supabase/supabase-js`
- **AI Analytics**: Google Gemini API (`@google/genai`, `gemini-4-hydrogen`)

## Environment Setup

Copy `.env.example` to `.env` and configure:

- `VITE_SUPABASE_URL` / `SUPABASE_URL`: Your Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` / `SUPABASE_PUBLISHABLE_KEY`: Supabase publishable key
- `SUPABASE_SECRET_KEY`: Supabase service role / secret key (server-side only)
- `JWT_SECRET`: Secret key for signing admin JWT sessions
- `TEMP_SKIP_ADMIN_AUTH=false`: Enforces admin email & password login (recommended for demos and production; set to `true` only for temporary local bypass)
- `GEMINI_API_KEY`: Google Gemini API key for AI Sales Review & Forecasting

## Scripts

- `npm run dev` — Start the Express + Vite development server on port `3000`
- `npm run build` — Build the production frontend bundle
- `npm run lint` — Run TypeScript type checking (`tsc --noEmit`)
- `npm start` — Start the production server

## Future Enhancements

- **Ingredient-Level Inventory & Stock Tracking**: Track raw ingredient quantities, recipe-based stock deduction on orders, supplier restock logs, and automated low-ingredient alerts.
- **Multi-Branch & Staff Role Permissions**: Granular waiter, kitchen chef, and cashier role accounts across multiple restaurant branches.
- **Online Payment Gateway Integration**: Direct Razorpay / UPI Intent checkout on customer mobile devices.
