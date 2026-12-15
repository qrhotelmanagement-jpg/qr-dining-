export type Language = 'en' | 'ta';

export type DishStatus = 'Pending' | 'Preparing' | 'Ready' | 'Served';

export type OverallOrderStatus =
  | 'NEW'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'PARTIAL_READY'
  | 'READY'
  | 'COMPLETED'
  | 'REJECTED';

export interface RestaurantSettings {
  id?: number;
  name: string;
  tamil_name: string;
  logo_url: string;
  address: string;
  phone: string;
  email: string;
  currency: string;
  tax_percent: number;
  service_charge_percent: number;
  upi_id?: string;
  upi_qr_url?: string;
  invoice_footer?: string;
  default_language: Language;
  available_languages: string;
  opening_hours: string;
}

export interface TableInfo {
  id: number;
  name: string;
  table_code?: string;
  capacity: number;
  qr_token: string;
  uniqueId?: string;
  is_active: number;
  is_archived: number;
  qrUrl?: string;
  qrDataUrl?: string;
  status?: 'Available' | 'Occupied' | 'Billing Pending' | 'Inactive' | 'Archived';
  activeOrdersCount?: number;
  totalOrdersCount?: number;
  created_at?: string;
}

export interface Category {
  id: number;
  name_en: string;
  name_ta: string;
  image_url: string;
  display_order: number;
  is_active: number;
  item_count?: number;
}

export interface MenuItem {
  id: number;
  category_id: number;
  category_name_en?: string;
  category_name_ta?: string;
  name_en: string;
  name_ta: string;
  description_en: string;
  description_ta: string;
  price: number;
  image_url: string;
  is_available: number;
  is_popular: number;
  is_recommended: number;
  prep_duration_mins: number;
  is_active: number;
}

export interface OrderItem {
  id: number;
  order_id: number;
  menu_item_id: number | null;
  name_en_snapshot: string;
  name_ta_snapshot: string;
  unit_price_snapshot: number;
  quantity: number;
  special_instructions: string;
  dish_status: DishStatus;
  prep_duration_mins: number;
  prep_started_at: string | null;
  estimated_ready_at: string | null;
  ready_at: string | null;
  status_history: { status: string; at: string; durationMins?: number }[];
}

export interface InvoiceRecord {
  id: number;
  invoice_number: string;
  order_id: number;
  order_number: string;
  table_name_snapshot: string;
  restaurant_snapshot_json: string;
  items_snapshot_json: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  service_charge_amount: number;
  grand_total: number;
  payment_method: string;
  payment_status: string;
  created_at: string;
}

export interface PaymentRecord {
  id: number;
  order_id: number;
  invoice_id: number;
  order_number?: string;
  table_name_snapshot?: string;
  invoice_number?: string;
  amount: number;
  method: 'Cash' | 'UPI';
  status: 'Pending' | 'Paid' | 'Failed' | 'Refunded';
  transaction_ref: string;
  notes: string;
  confirmed_by_name: string;
  confirmed_at: string | null;
  refunded_at: string | null;
  created_at: string;
}

export interface OrderRecord {
  id: number;
  order_number: string;
  tracking_token: string;
  table_id: number;
  table_name_snapshot: string;
  table_code_snapshot?: string;
  table_unique_id?: string;
  customer_name?: string;
  customer_phone?: string;
  guest_count?: number;
  subtotal: number;
  discount_amount: number;
  tax_percent_snapshot: number;
  tax_amount: number;
  service_charge_percent_snapshot: number;
  service_charge_amount: number;
  grand_total: number;
  overall_status: OverallOrderStatus;
  payment_status: 'Pending' | 'Paid' | 'Failed' | 'Refunded';
  rejection_reason: string;
  special_instructions: string;
  accepted_at: string | null;
  prep_started_at: string | null;
  estimated_ready_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  items: OrderItem[];
  invoice: InvoiceRecord | null;
  payments: PaymentRecord[];
  serverNow?: string;
}

export interface DashboardMetrics {
  todayOrders: number;
  todayRevenue: number;
  totalOrders: number;
  newOrders: number;
  acceptedOrders: number;
  preparingOrders: number;
  readyOrders: number;
  completedOrders: number;
  rejectedOrders: number;
  pendingPaymentsCount: number;
  pendingPaymentsAmount: number;
  paidInvoicesCount: number;
  totalTables: number;
  availableTables: number;
  occupiedTables: number;
  billingPendingTables: number;
  outOfStockCount?: number;
}

export interface ReportsData {
  summary: {
    totalOrders: number;
    collectedRevenue: number;
    refundedAmount: number;
    pendingAmount: number;
    paidOrdersCount: number;
    unpaidOrdersCount: number;
    cashCollected: number;
    upiCollected: number;
  };
  timeSeries: { date: string; revenue: number; orders: number }[];
  bestDishes: { name: string; total_qty: number; paid_revenue: number }[];
  leastDishes: { name: string; total_qty: number; paid_revenue: number }[];
  categorySales: { category: string; total_qty: number; paid_revenue: number }[];
  tableSales: { table_name: string; order_count: number; paid_revenue: number }[];
}

export interface SalesAiInsights {
  generatedAt: string;
  model: string;
  executiveReview: string;
  salesPrediction: {
    horizonLabel: string;
    projectedRevenueMin: number;
    projectedRevenueMax: number;
    projectedOrders: number;
    confidenceLevel: 'Low' | 'Medium' | 'High';
    expectedPeakNote: string;
    forecastBasis: string;
  };
  keyInsights: {
    title: string;
    detail: string;
    tone: 'positive' | 'warning' | 'opportunity';
  }[];
  menuActions: {
    target: string;
    recommendation: string;
    expectedImpact: string;
  }[];
  nextSteps: string[];
  questionAnswer: string;
}

export interface TableAlert {
  id: string;
  tableId: number;
  tableName: string;
  tableCode: string;
  type: 'WAITER' | 'BILL';
  customerName: string;
  trackingToken: string;
  note: string;
  status: 'OPEN' | 'ACKNOWLEDGED';
  createdAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
}

