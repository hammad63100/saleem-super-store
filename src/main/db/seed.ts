// ─── Demo seed data — realistic Pakistani supermarket starter dataset ───────
// ~34 products with PKR prices, suppliers, categories, barcodes, batches,
// opening stock, historical invoices plus Phase 2/3 demo data: customers,
// credit sales & collections, purchase orders, goods receipts, supplier
// payments & returns, cash shift, employees, attendance, payroll and expenses
// — so every screen has meaningful data to explore. Marked in settings as demo.
import { getDb, round2 } from './connection'
import { saveProduct } from '../services/products'
import { checkout, holdCart } from '../services/pos'
import { logAudit } from '../services/audit'
import { createUser } from '../services/auth'
import { saveCustomer, recordCollection } from '../services/customers'
import { savePurchaseOrder, approvePurchaseOrder, receiveGoods, paySupplier, createPurchaseReturn } from '../services/purchasing'
import { openShift, cashMove } from '../services/shifts'
import { createSaleReturn } from '../services/returns'
import { saveEmployee, saveAttendance, openPayrollPeriod, approvePayrollPeriod, payPayrollPeriod } from '../services/employees'
import { saveExpense } from '../services/finance'
import { postJournal, ACC } from '../services/ledger'
import type { ProductInput } from '../../shared/types'

function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

function dateDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
}

export function isSeeded(): boolean {
  const row = getDb().prepare('SELECT 1 FROM products LIMIT 1').get()
  return Boolean(row)
}

export function seedDemoData(): { products: number; sales: number } {
  const db = getDb()

  // ── Demo salesperson login (roles feature pack) ──
  // The store owner (admin) is created on the first-run setup screen; this
  // seeded salesperson account lets you try the restricted POS-only view.
  if (!db.prepare("SELECT 1 FROM users WHERE username = 'bilal'").get()) {
    createUser({
      username: 'bilal',
      displayName: 'Bilal Ahmed',
      role: 'salesperson',
      password: 'bilal123'
    })
  }

  // ── Reference data ──
  const ensureTax = db.prepare('INSERT OR IGNORE INTO tax_categories (name, rate_percent, is_default) VALUES (?, ?, ?)')
  ensureTax.run('Zero-rated (Grocery)', 0, 1)
  ensureTax.run('Standard 17%', 17, 0)
  ensureTax.run('Reduced 10%', 10, 0)

  const ensureCat = (name: string): number => {
    db.prepare('INSERT OR IGNORE INTO categories (name) VALUES (?)').run(name)
    return (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id
  }
  const cat = {
    staples: ensureCat('Staples & Grains'),
    cooking: ensureCat('Cooking Essentials'),
    dairy: ensureCat('Dairy & Bakery'),
    beverages: ensureCat('Beverages'),
    snacks: ensureCat('Snacks & Confectionery'),
    home: ensureCat('Home Care'),
    personal: ensureCat('Personal Care'),
    frozen: ensureCat('Frozen Foods')
  }

  const ensureSupplier = (name: string, phone: string, terms?: string): number => {
    db.prepare('INSERT OR IGNORE INTO suppliers (name, phone, payment_terms) VALUES (?, ?, ?)').run(name, phone, terms ?? null)
    return (db.prepare('SELECT id FROM suppliers WHERE name = ?').get(name) as { id: number }).id
  }
  const sup = {
    metro: ensureSupplier('Metropolitan Trading Co.', '0300-1234567', 'Net 15 days'),
    alkaram: ensureSupplier('Al-Karam Distributors', '0321-9876543', 'Net 30 days'),
    unilever: ensureSupplier('Unilever Pakistan Depot', '042-35678901', 'Cash on delivery'),
    nestle: ensureSupplier('Nestlé Regional Dealer', '0301-4567890', 'Net 15 days'),
    tapal: ensureSupplier('Tapal Tea Depot', '0333-2233445', 'Net 7 days'),
    bakery: ensureSupplier('City Fresh Bakery', '0345-6677889', 'Cash on delivery'),
    kn: ensureSupplier("K&N's Frozen Foods Dealer", '0308-1122334', 'Net 15 days')
  }

  const taxZero = (db.prepare("SELECT id FROM tax_categories WHERE name = 'Zero-rated (Grocery)'").get() as { id: number }).id
  const taxStd = (db.prepare("SELECT id FROM tax_categories WHERE name = 'Standard 17%'").get() as { id: number }).id

  const P = (p: Partial<ProductInput> & { sku: string; name: string }): ProductInput => ({
    categoryId: null,
    brand: null,
    supplierId: null,
    baseUnit: 'pcs',
    retailPrice: 0,
    taxCategoryId: taxZero,
    reorderLevel: 0,
    location: null,
    trackBatches: false,
    expiryWarningDays: 30,
    isActive: true,
    openingStock: 0,
    openingCost: 0,
    openingBatchCode: null,
    openingExpiryDate: null,
    barcodes: [],
    packs: [],
    ...p
  })

  const products: ProductInput[] = [
    // ── Staples & grains ──
    P({ sku: 'STP-RICE-5K', name: 'Super Kernel Basmati Rice 5kg', categoryId: cat.staples, brand: 'Good Grains', supplierId: sup.alkaram, retailPrice: 2450, openingStock: 25, openingCost: 2150, reorderLevel: 8, barcodes: ['8001234500016'], packs: [{ unitName: 'carton', basePerUnit: 4, price: 9500 }] }),
    P({ sku: 'STP-RICE-KG', name: 'Basmati Rice (loose, per kg)', categoryId: cat.staples, brand: 'Good Grains', supplierId: sup.alkaram, baseUnit: 'kg', retailPrice: 350, openingStock: 80, openingCost: 310, reorderLevel: 25 }),
    P({ sku: 'STP-ATTA-10K', name: 'Sunridge Chakki Atta 10kg', categoryId: cat.staples, brand: 'Sunridge', supplierId: sup.metro, retailPrice: 1800, openingStock: 20, openingCost: 1650, reorderLevel: 6, barcodes: ['8001234500023'] }),
    P({ sku: 'STP-SUGAR-1K', name: 'Refined Sugar (Cheeni) 1kg', categoryId: cat.staples, brand: 'Millat', supplierId: sup.metro, retailPrice: 195, openingStock: 120, openingCost: 172, reorderLevel: 40, barcodes: ['8001234500030'] }),
    P({ sku: 'STP-DAAL-MASOOR', name: 'Masoor Daal 1kg', categoryId: cat.staples, brand: 'Millat', supplierId: sup.metro, retailPrice: 385, openingStock: 45, openingCost: 340 }),
    P({ sku: 'STP-KHAJOOR-500', name: 'Dates (Khajoor) 500g pack', categoryId: cat.staples, brand: 'Sindh Farms', supplierId: sup.metro, retailPrice: 550, openingStock: 18, openingCost: 450 }),

    // ── Cooking essentials ──
    P({ sku: 'CKG-OIL-5L', name: 'Sufi Cooking Oil 5L pouch', categoryId: cat.cooking, brand: 'Sufi', supplierId: sup.metro, retailPrice: 3450, openingStock: 15, openingCost: 3200, reorderLevel: 5, barcodes: ['8001234500047'] }),
    P({ sku: 'CKG-GHEE-1K', name: 'Dalda Banaspati Ghee 1kg tin', categoryId: cat.cooking, brand: 'Dalda', supplierId: sup.metro, retailPrice: 720, openingStock: 36, openingCost: 640, barcodes: ['8001234500054'] }),
    P({ sku: 'CKG-MEEZAN-5K', name: 'Meezan Banaspati 5kg', categoryId: cat.cooking, brand: 'Meezan', supplierId: sup.metro, retailPrice: 2950, openingStock: 10, openingCost: 2700 }),
    P({ sku: 'CKG-SALT-800', name: 'National Iodized Salt 800g', categoryId: cat.cooking, brand: 'National', supplierId: sup.metro, retailPrice: 55, openingStock: 60, openingCost: 42 }),
    P({ sku: 'CKG-CHILLI-200', name: 'Red Chilli Powder 200g', categoryId: cat.cooking, brand: 'National', supplierId: sup.metro, retailPrice: 260, openingStock: 30, openingCost: 210 }),
    P({ sku: 'CKG-NATL-CHKN', name: 'National Chicken Masala 50g', categoryId: cat.cooking, brand: 'National', supplierId: sup.metro, retailPrice: 110, openingStock: 48, openingCost: 88, barcodes: ['8001234500061'] }),
    P({ sku: 'CKG-SHAN-BIRY', name: 'Shan Biryani Masala 50g', categoryId: cat.cooking, brand: 'Shan', supplierId: sup.metro, retailPrice: 95, openingStock: 0, openingCost: 78, reorderLevel: 12, barcodes: ['8001234500078'] }),
    P({ sku: 'CKG-VINEGAR-500', name: 'Al-Wali White Vinegar 500ml', categoryId: cat.cooking, brand: 'Al-Wali', supplierId: sup.metro, retailPrice: 145, openingStock: 22, openingCost: 118 }),

    // ── Dairy & bakery ──
    P({ sku: 'DRY-OLPERS-1L', name: 'Olpers UHT Milk 1L', categoryId: cat.dairy, brand: 'Olpers', supplierId: sup.nestle, retailPrice: 320, openingStock: 40, openingCost: 285, reorderLevel: 12, trackBatches: true, openingBatchCode: 'OLP-2609A', openingExpiryDate: daysFromNow(25), barcodes: ['8001234500085'] }),
    P({ sku: 'DRY-DAHI-400', name: 'Nurpur Dahi 400g', categoryId: cat.dairy, brand: 'Nurpur', supplierId: sup.nestle, retailPrice: 180, openingStock: 24, openingCost: 150, trackBatches: true, openingBatchCode: 'NPD-2611A', openingExpiryDate: daysFromNow(4), barcodes: ['8001234500092'] }),
    P({ sku: 'DRY-BUTTER-200', name: 'Nurpur Butter 200g', categoryId: cat.dairy, brand: 'Nurpur', supplierId: sup.nestle, retailPrice: 640, openingStock: 16, openingCost: 560, barcodes: ['8001234500108'] }),
    P({ sku: 'DRY-YOG-LOOSE', name: 'Fresh Yogurt (loose, per kg)', categoryId: cat.dairy, brand: 'Desi Dairy', supplierId: sup.nestle, baseUnit: 'kg', retailPrice: 340, openingStock: 12, openingCost: 280, reorderLevel: 5 }),
    P({ sku: 'DRY-EGG-DZN', name: 'Farm Eggs (dozen)', categoryId: cat.dairy, brand: 'Sadiq Poultry', supplierId: sup.metro, baseUnit: 'dozen', retailPrice: 380, openingStock: 30, openingCost: 330, reorderLevel: 10, trackBatches: true, openingBatchCode: 'EGG-2611', openingExpiryDate: daysFromNow(14) }),
    P({ sku: 'DRY-MILK-LOOSE', name: 'Fresh Milk (loose, per litre)', categoryId: cat.dairy, brand: 'Desi Dairy', supplierId: sup.nestle, baseUnit: 'L', retailPrice: 260, openingStock: 20, openingCost: 230, reorderLevel: 8, trackBatches: true, openingBatchCode: 'FM-2611A', openingExpiryDate: daysFromNow(2) }),
    P({ sku: 'DRY-BREAD-LRG', name: 'Large Bread (fresh bakery)', categoryId: cat.dairy, brand: 'City Fresh', supplierId: sup.bakery, retailPrice: 160, openingStock: 14, openingCost: 120, reorderLevel: 6, trackBatches: true, openingBatchCode: 'BRD-TODAY', openingExpiryDate: daysFromNow(3) }),

    // ── Beverages ──
    P({ sku: 'BEV-COKE-15L', name: 'Coca-Cola 1.5L bottle', categoryId: cat.beverages, brand: 'Coca-Cola', supplierId: sup.metro, retailPrice: 220, openingStock: 48, openingCost: 190, reorderLevel: 12, taxCategoryId: taxStd, barcodes: ['8001234500115'] }),
    P({ sku: 'BEV-SPRITE-15L', name: 'Sprite 1.5L bottle', categoryId: cat.beverages, brand: 'Sprite', supplierId: sup.metro, retailPrice: 220, openingStock: 36, openingCost: 190, taxCategoryId: taxStd }),
    P({ sku: 'BEV-STING-500', name: 'Sting Energy Drink 500ml', categoryId: cat.beverages, brand: 'Sting', supplierId: sup.metro, retailPrice: 150, openingStock: 24, openingCost: 125, taxCategoryId: taxStd }),
    P({ sku: 'BEV-WATER-15L', name: 'Nestle Pure Life Water 1.5L', categoryId: cat.beverages, brand: 'Nestlé', supplierId: sup.nestle, retailPrice: 90, openingStock: 60, openingCost: 70, barcodes: ['8001234500122'] }),
    P({ sku: 'BEV-JUICE-1L', name: 'Shezan Orange Juice 1L', categoryId: cat.beverages, brand: 'Shezan', supplierId: sup.metro, retailPrice: 330, openingStock: 18, openingCost: 290, trackBatches: true, openingBatchCode: 'SHZ-2608', openingExpiryDate: daysFromNow(45) }),

    // ── Snacks ──
    P({ sku: 'SNK-SOOPER', name: 'Peak Freans Sooper Biscuits 6-pack', categoryId: cat.snacks, brand: 'Peak Freans', supplierId: sup.metro, retailPrice: 130, openingStock: 40, openingCost: 105, barcodes: ['8001234500139'] }),
    P({ sku: 'SNK-EATI', name: 'Eati Fun Biscuits pack', categoryId: cat.snacks, brand: 'Eati', supplierId: sup.metro, retailPrice: 60, openingStock: 55, openingCost: 48 }),
    P({ sku: 'SNK-LAYS-30', name: 'Lays Masala 30g', categoryId: cat.snacks, brand: 'Lays', supplierId: sup.metro, retailPrice: 50, openingStock: 3, openingCost: 40, reorderLevel: 10, barcodes: ['8001234500146'] }),
    P({ sku: 'SNK-DAIRY-MILK', name: 'Cadbury Dairy Milk 40g', categoryId: cat.snacks, brand: 'Cadbury', supplierId: sup.metro, retailPrice: 120, openingStock: 30, openingCost: 98 }),
    P({ sku: 'SNK-CHEWS-GRN', name: 'Chewing Gum (green) pack', categoryId: cat.snacks, brand: 'Chewy', supplierId: sup.metro, retailPrice: 20, openingStock: 100, openingCost: 14 }),

    // ── Home care ──
    P({ sku: 'HOM-SURF-200', name: 'Surf Excel Washing Powder 200g', categoryId: cat.home, brand: 'Surf Excel', supplierId: sup.unilever, retailPrice: 130, openingStock: 42, openingCost: 108, taxCategoryId: taxStd, barcodes: ['8001234500153'] }),
    P({ sku: 'HOM-VIM-150', name: 'Vim Dishwashing Bar 150g', categoryId: cat.home, brand: 'Vim', supplierId: sup.unilever, retailPrice: 60, openingStock: 50, openingCost: 48, taxCategoryId: taxStd }),
    P({ sku: 'HOM-HARPIC-500', name: 'Harpic Toilet Cleaner 500ml', categoryId: cat.home, brand: 'Harpic', supplierId: sup.unilever, retailPrice: 430, openingStock: 20, openingCost: 370, taxCategoryId: taxStd }),
    P({ sku: 'HOM-MATCHBOX', name: 'Safety Matchbox (10 pcs)', categoryId: cat.home, brand: 'Diamond', supplierId: sup.metro, retailPrice: 25, openingStock: 80, openingCost: 18 }),

    // ── Personal care ──
    P({ sku: 'PRC-LIFEBUOY', name: 'Lifebuoy Soap 115g', categoryId: cat.personal, brand: 'Lifebuoy', supplierId: sup.unilever, retailPrice: 150, openingStock: 36, openingCost: 125, taxCategoryId: taxStd, barcodes: ['8001234500160'] }),
    P({ sku: 'PRC-COLGATE-100', name: 'Colgate Toothpaste 100g', categoryId: cat.personal, brand: 'Colgate', supplierId: sup.metro, retailPrice: 240, openingStock: 28, openingCost: 205, taxCategoryId: taxStd }),
    P({ sku: 'PRC-HEAD-170', name: 'Head & Shoulders Shampoo 170ml', categoryId: cat.personal, brand: 'Head & Shoulders', supplierId: sup.unilever, retailPrice: 560, openingStock: 15, openingCost: 490, taxCategoryId: taxStd }),

    // ── Frozen ──
    P({ sku: 'FRZ-KNS-NUG', name: "K&N's Chicken Nuggets 500g", categoryId: cat.frozen, brand: "K&N's", supplierId: sup.kn, retailPrice: 780, openingStock: 12, openingCost: 690, reorderLevel: 5, trackBatches: true, openingBatchCode: 'KN-2609', openingExpiryDate: daysFromNow(60), barcodes: ['8001234500177'] })
  ]

  let count = 0
  for (const p of products) {
    saveProduct(p)
    count++
  }

  // Opening books journal: inventory at cost → owner capital (FIN-02 baseline)
  const openingInvRow = db
    .prepare(
      `SELECT COALESCE(SUM(quantity * unit_cost), 0) AS v FROM inventory_movements
       WHERE bucket = 'available' AND unit_cost IS NOT NULL`
    )
    .get() as { v: number }
  const openingInv = round2(openingInvRow.v)
  if (openingInv > 0) {
    postJournal(
      [
        { account: ACC.INVENTORY, debit: openingInv },
        { account: ACC.OWNER_CAPITAL, credit: openingInv }
      ],
      'Opening balances — inventory at cost',
      'seed_opening',
      'seed'
    )
  }

  // An already-expired batch of yogurt on hand (blocked from sale, shows alert)
  db.prepare(
    `INSERT INTO inventory_movements
      (product_id, movement_type, bucket, quantity, unit_cost, balance_after, batch_code, expiry_date, reason, reference_type)
     VALUES ((SELECT id FROM products WHERE sku = 'DRY-DAHI-400'), 'purchase_receipt', 'available', 4, 150,
             (SELECT COALESCE(SUM(quantity),0) FROM inventory_movements
              WHERE product_id = (SELECT id FROM products WHERE sku='DRY-DAHI-400') AND bucket='available') + 4,
             'NPD-2605B', ?, 'Demo expired batch', 'seed')`
  ).run(daysFromNow(-6))

  // ── Employees (HR-01) ──
  const empKamran = saveEmployee({
    name: 'Kamran Iqbal',
    phone: '0311-2233445',
    address: 'Shah Faisal Colony',
    jobTitle: 'Shop Helper',
    department: 'Sales',
    joiningDate: '2024-03-15',
    salaryType: 'monthly',
    basicSalary: 18000,
    emergencyContact: 'Iqbal Ahmed (brother) 0311-9988776',
    notes: 'Part-time counter support and shelf stocking.'
  })
  const empSana = saveEmployee({
    name: 'Sana Batool',
    phone: '0345-1122334',
    address: 'Gulshan Block 4',
    jobTitle: 'Shelf Attendant',
    department: 'Sales',
    joiningDate: '2025-01-05',
    salaryType: 'monthly',
    basicSalary: 15000,
    emergencyContact: 'Batool Bibi (mother) 0345-5566778',
    notes: null
  })
  const empRashid = saveEmployee({
    name: 'Rashid Mehmood',
    phone: '0300-7766554',
    address: 'Malir Halt',
    jobTitle: 'Cleaner',
    department: 'Facilities',
    joiningDate: '2025-06-01',
    salaryType: 'monthly',
    basicSalary: 8000,
    emergencyContact: null,
    notes: 'Part-time evening shift.'
  })

  // ── Customers (CRM-01) ──
  const custHafiz = saveCustomer({
    name: 'Hafiz Sweets Shop',
    phone: '0301-4455667',
    address: 'Shop 12, Bazaar Lane',
    openingBalance: 2500,
    creditLimit: 20000,
    notes: 'Wholesale buyer, weekly collections.',
    isActive: true
  })
  const custBilal = saveCustomer({
    name: 'Bilal Ahmed',
    phone: '0333-8899001',
    address: 'House 45, Street 7',
    openingBalance: 0,
    creditLimit: 5000,
    notes: 'Regular monthly-credit customer.',
    isActive: true
  })
  const custFarzana = saveCustomer({
    name: 'Mrs. Farzana Khalid',
    phone: '0321-3344556',
    address: null,
    openingBalance: 0,
    creditLimit: 3000,
    notes: null,
    isActive: true
  })

  let sales = 0
  // ── Backdated sales across the month (trend charts, reports) ────────────
  // Recorded BEFORE the shift opens, so the drawer only tracks today's cash.
  const bySku = (sku: string): number =>
    (db.prepare('SELECT id FROM products WHERE sku = ?').get(sku) as { id: number }).id
  const price = (sku: string): number =>
    (db.prepare('SELECT retail_price FROM products WHERE sku = ?').get(sku) as { retail_price: number }).retail_price
  const taxRate = (sku: string): number =>
    (
      db
        .prepare('SELECT COALESCE(t.rate_percent, 0) AS r FROM products p LEFT JOIN tax_categories t ON t.id = p.tax_category_id WHERE p.sku = ?')
        .get(sku) as { r: number }
    ).r
  const pool = ['STP-SUGAR-1K', 'STP-RICE-KG', 'CKG-SALT-800', 'BEV-WATER-15L', 'HOM-MATCHBOX', 'SNK-CHEWS-GRN',
    'SNK-EATI', 'SNK-SOOPER', 'HOM-VIM-150', 'HOM-SURF-200', 'PRC-LIFEBUOY', 'PRC-COLGATE-100',
    'BEV-SPRITE-15L', 'DRY-EGG-DZN', 'CKG-GHEE-1K']
  let rng = 20261129
  const rand = (): number => {
    rng = (rng * 1103515245 + 12345) % 2147483648
    return rng / 2147483648
  }
  const usedPerSku = new Map<string, number>()
  for (let day = 26; day >= 1; day--) {
    const salesToday = 1 + Math.floor(rand() * 2) // 1–2 sales per day
    for (let s = 0; s < salesToday; s++) {
      const lineCount = 2 + Math.floor(rand() * 2) // 2–3 lines
      const lines: { sku: string; qty: number }[] = []
      for (let l = 0; l < lineCount; l++) {
        const sku = pool[Math.floor(rand() * pool.length)]
        const used = usedPerSku.get(sku) ?? 0
        if (used >= 24) continue // keep within seeded stock
        if (lines.some((x) => x.sku === sku)) continue // no duplicate lines per sale
        const qty = 1 + Math.floor(rand() * 2)
        usedPerSku.set(sku, used + qty)
        lines.push({ sku, qty })
      }
      if (!lines.length) continue
      const method = rand() < 0.78 ? 'cash' : rand() < 0.6 ? 'card' : 'wallet'
      const total = round2(
        lines.reduce((sum, l) => sum + l.qty * price(l.sku) * (1 + taxRate(l.sku) / 100), 0)
      )
      const ts = new Date(Date.now() - (day * 86_400_000) + (9 + Math.floor(rand() * 10)) * 3_600_000)
      const sale = checkout({
        cartToken: `demo-hist-${day}-${s}-${rng}`,
        lines: lines.map((l) => ({
          productId: bySku(l.sku),
          qty: l.qty,
          unit: 'base',
          unitPrice: price(l.sku),
          discount: 0
        })),
        payments: [{ method: method as 'cash' | 'card' | 'wallet', amount: total }],
        invoiceDiscount: 0,
        cashReceived: method === 'cash' ? total : 0,
        customerName: null,
        notes: null
      })
      db.prepare('UPDATE sales SET created_at = ?, completed_at = ? WHERE id = ?').run(ts.toISOString(), ts.toISOString(), sale.id)
      db.prepare('UPDATE payments SET created_at = ? WHERE sale_id = ?').run(ts.toISOString(), sale.id)
      sales++
    }
  }

  // ── Cash shift opened before the day's sales (ACC-01) ──
  openShift(5000, 'Morning shift — demo data', empKamran.id)
  cashMove({
    kind: 'cash_in',
    amount: 120000,
    reference: 'CAP-NOV',
    note: 'Owner working capital injection for the month'
  })

  // ── Today's invoices so history & dashboard have data ──

  const demoSales: { lines: { sku: string; qty: number }[]; method: 'cash' | 'card' | 'wallet'; minutesAgo: number; customer?: string }[] = [
    { lines: [{ sku: 'STP-RICE-5K', qty: 1 }, { sku: 'STP-SUGAR-1K', qty: 2 }], method: 'cash', minutesAgo: 260 },
    { lines: [{ sku: 'BEV-COKE-15L', qty: 2 }, { sku: 'SNK-LAYS-30', qty: 3 }], method: 'card', minutesAgo: 190, customer: 'Walk-in (card)' },
    { lines: [{ sku: 'DRY-OLPERS-1L', qty: 2 }, { sku: 'DRY-BREAD-LRG', qty: 1 }, { sku: 'DRY-EGG-DZN', qty: 1 }], method: 'cash', minutesAgo: 120 },
    { lines: [{ sku: 'STP-RICE-KG', qty: 2.5 }, { sku: 'CKG-GHEE-1K', qty: 1 }], method: 'cash', minutesAgo: 45 }
  ]

  let lastCashSaleId = 0
  for (const s of demoSales) {
    const total = round2(
      s.lines.reduce((sum, l) => {
        const row = db
          .prepare(
            `SELECT p.retail_price AS price, COALESCE(t.rate_percent, 0) AS rate
             FROM products p LEFT JOIN tax_categories t ON t.id = p.tax_category_id
             WHERE p.sku = ?`
          )
          .get(l.sku) as { price: number; rate: number }
        return sum + l.qty * row.price * (1 + row.rate / 100)
      }, 0)
    )
    const sale = checkout({
      cartToken: `demo-${s.minutesAgo}-${Math.random().toString(36).slice(2)}`,
      lines: s.lines.map((l) => ({
        productId: bySku(l.sku),
        qty: l.qty,
        unit: 'base',
        unitPrice: price(l.sku),
        discount: 0
      })),
      payments: [{ method: s.method, amount: total }],
      invoiceDiscount: 0,
      cashReceived: s.method === 'cash' ? total : 0,
      customerName: s.customer ?? null,
      notes: null,
      employeeId: s.method === 'cash' ? empKamran.id : null
    })
    db.prepare('UPDATE sales SET created_at = ?, completed_at = ? WHERE id = ?').run(
      new Date(Date.now() - s.minutesAgo * 60_000).toISOString(),
      new Date(Date.now() - s.minutesAgo * 60_000).toISOString(),
      sale.id
    )
    db.prepare('UPDATE payments SET created_at = ? WHERE sale_id = ?').run(
      new Date(Date.now() - s.minutesAgo * 60_000).toISOString(),
      sale.id
    )
    if (s.method === 'cash') lastCashSaleId = sale.id
    sales++
  }

  // ── Credit sale + partial collection (CRM-02, PRD §9.1) ──
  const creditTotal = round2(2 * price('CKG-OIL-5L') + price('CKG-GHEE-1K'))
  checkout({
    cartToken: 'demo-credit-1',
    lines: [
      { productId: bySku('CKG-OIL-5L'), qty: 2, unit: 'pcs', unitPrice: price('CKG-OIL-5L'), discount: 0 },
      { productId: bySku('CKG-GHEE-1K'), qty: 1, unit: 'pcs', unitPrice: price('CKG-GHEE-1K'), discount: 0 }
    ],
    payments: [{ method: 'credit', amount: creditTotal }],
    invoiceDiscount: 0,
    cashReceived: 0,
    customerName: null,
    notes: 'Weekly grocery — credit',
    customerId: custHafiz.id
  })
  sales++
  recordCollection({
    customerId: custHafiz.id,
    saleId: null,
    amount: 2000,
    method: 'cash',
    reference: 'RCPT-101',
    note: 'Part-weekly collection'
  })

  // Smaller credit sale for Bilal with partial collection
  const bilalCredit = round2(price('DRY-BUTTER-200') + 2 * price('SNK-DAIRY-MILK'))
  checkout({
    cartToken: 'demo-credit-2',
    lines: [
      { productId: bySku('DRY-BUTTER-200'), qty: 1, unit: 'pcs', unitPrice: price('DRY-BUTTER-200'), discount: 0 },
      { productId: bySku('SNK-DAIRY-MILK'), qty: 2, unit: 'pcs', unitPrice: price('SNK-DAIRY-MILK'), discount: 0 }
    ],
    payments: [{ method: 'credit', amount: bilalCredit }],
    invoiceDiscount: 0,
    cashReceived: 0,
    customerName: null,
    notes: null,
    customerId: custBilal.id
  })
  sales++
  recordCollection({
    customerId: custBilal.id,
    saleId: null,
    amount: 300,
    method: 'cash',
    reference: null,
    note: 'Part payment'
  })

  // ── One sale return with cash refund (POS-10) ──
  const cashSale = db
    .prepare("SELECT si.id AS sale_item_id FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.id = ? AND si.sku_snapshot = 'STP-RICE-KG' LIMIT 1")
    .get(lastCashSaleId) as { sale_item_id: number } | undefined
  if (cashSale) {
    createSaleReturn({
      saleId: lastCashSaleId,
      refundMethod: 'cash',
      reason: 'Customer returned one kg of rice (wrong brand)',
      lines: [{ saleItemId: cashSale.sale_item_id, qty: 1, resalable: true }]
    })
  }

  // ── Purchasing: draft PO, approved PO + GRN + partial payment (PUR-01..03) ──
  savePurchaseOrder({
    supplierId: sup.metro,
    expectedDate: daysFromNow(4),
    notes: 'Weekly staples restock (draft — waiting for owner confirmation)',
    lines: [
      { productId: bySku('STP-SUGAR-1K'), qty: 100, unitCost: 172 },
      { productId: bySku('STP-DAAL-MASOOR'), qty: 30, unitCost: 340 }
    ]
  })
  const po = savePurchaseOrder({
    supplierId: sup.alkaram,
    expectedDate: daysFromNow(1),
    notes: 'Monthly staples order',
    lines: [
      { productId: bySku('STP-ATTA-10K'), qty: 20, unitCost: 1650 },
      { productId: bySku('CKG-OIL-5L'), qty: 15, unitCost: 3200 }
    ]
  })
  approvePurchaseOrder(po.id)
  const grn1 = receiveGoods({
    poId: po.id,
    supplierId: sup.alkaram,
    supplierInvoiceNo: 'AKD-11842',
    invoiceDate: dateDaysAgo(10),
    dueDate: dateDaysAgo(-20),
    deliveryCharges: 800,
    notes: 'Full delivery against PO, batch tracked',
    lines: [
      { productId: bySku('STP-ATTA-10K'), qty: 20, unitCost: 1650, batchCode: null, expiryDate: null },
      { productId: bySku('CKG-OIL-5L'), qty: 15, unitCost: 3200, batchCode: 'SUF-2702', expiryDate: daysFromNow(240) }
    ]
  })
  // Partial payment (PRD §9.1: partial payments reduce outstanding once)
  paySupplier({
    supplierId: sup.alkaram,
    grnId: grn1.id,
    amount: 25000,
    method: 'cash',
    reference: 'TXN-88231',
    note: 'Partial payment'
  })

  // A second, overdue unpaid supplier invoice (payable ageing demo)
  receiveGoods({
    poId: null,
    supplierId: sup.metro,
    supplierInvoiceNo: 'MTC-77310',
    invoiceDate: dateDaysAgo(40),
    dueDate: dateDaysAgo(10),
    deliveryCharges: 0,
    notes: 'Direct delivery — beverages restock',
    lines: [
      { productId: bySku('BEV-COKE-15L'), qty: 24, unitCost: 190, batchCode: null, expiryDate: null },
      { productId: bySku('SNK-SOOPER'), qty: 30, unitCost: 105, batchCode: null, expiryDate: null }
    ]
  })

  // ── Purchase return with supplier credit (PUR-04) ──
  createPurchaseReturn({
    supplierId: sup.metro,
    grnId: null,
    settlement: 'credit',
    method: null,
    reason: '5 salt packs arrived torn packaging',
    lines: [{ productId: bySku('CKG-SALT-800'), qty: 5, unitCost: 42, batchCode: null }]
  })

  // ── Attendance for the last 3 days (HR-02) ──
  for (let d = 1; d <= 3; d++) {
    const date = dateDaysAgo(d)
    saveAttendance({
      employeeId: empKamran.id,
      date,
      checkIn: `${date}T09:02:00Z`,
      checkOut: `${date}T20:10:00Z`,
      status: 'present',
      note: null
    })
    saveAttendance({
      employeeId: empSana.id,
      date,
      checkIn: d === 2 ? `${date}T09:40:00Z` : `${date}T09:00:00Z`,
      checkOut: `${date}T19:55:00Z`,
      status: d === 2 ? 'late' : 'present',
      note: d === 2 ? 'Bus delay' : null
    })
    saveAttendance({
      employeeId: empRashid.id,
      date,
      checkIn: `${date}T16:00:00Z`,
      checkOut: `${date}T22:00:00Z`,
      status: 'present',
      note: 'Evening cleaning shift'
    })
  }

  // ── Payroll: last month approved & paid, this month draft (HR-03) ──
  const lastMonth = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 7)
  const thisMonth = new Date().toISOString().slice(0, 7)
  const lastPeriod = openPayrollPeriod(lastMonth, 'Includes 1 day Eid bonus')
  approvePayrollPeriod(lastPeriod.id)
  payPayrollPeriod(lastPeriod.id, 'cash')
  openPayrollPeriod(thisMonth, null)

  // ── Expenses across the month (FIN-01) ──
  saveExpense({
    category: 'Rent',
    amount: 15000,
    expenseDate: dateDaysAgo(25),
    method: 'cash',
    payee: 'Malir Property Trust',
    reference: 'RENT-NOV',
    description: 'Monthly shop rent',
    status: 'paid'
  })
  saveExpense({
    category: 'Electricity',
    amount: 6500,
    expenseDate: dateDaysAgo(18),
    method: 'cash',
    payee: 'K-Electric',
    reference: 'KE-99201',
    description: 'Monthly electricity bill',
    status: 'paid'
  })
  saveExpense({
    category: 'Transport',
    amount: 3500,
    expenseDate: dateDaysAgo(9),
    method: 'cash',
    payee: 'Rashid (rickshaw)',
    reference: null,
    description: 'Goods pickup from Metro depot',
    status: 'paid'
  })
  saveExpense({
    category: 'Maintenance',
    amount: 4200,
    expenseDate: dateDaysAgo(5),
    method: 'cash',
    payee: 'Cooler Point',
    reference: 'MR-556',
    description: 'Deep freezer repair',
    status: 'paid'
  })
  saveExpense({
    category: 'Supplies',
    amount: 1800,
    expenseDate: dateDaysAgo(2),
    method: 'cash',
    payee: 'Bazaar Printers',
    reference: null,
    description: 'Receipt paper rolls + poly bags',
    status: 'unpaid'
  })

  // One held cart for the POS hold/resume demo
  holdCart(
    [
      { productId: bySku('DRY-BUTTER-200'), qty: 1, unit: 'pcs', unitPrice: price('DRY-BUTTER-200'), discount: 0 },
      { productId: bySku('SNK-DAIRY-MILK'), qty: 2, unit: 'pcs', unitPrice: price('SNK-DAIRY-MILK'), discount: 0 }
    ],
    'Bilal (regular customer)'
  )

  // Attribute the three most recent invoices to the demo salesperson so the
  // restricted salesperson view has history to explore.
  db.prepare(
    `UPDATE sales SET created_by = 'bilal' WHERE status = 'completed' AND id IN (
       SELECT id FROM sales WHERE status = 'completed' ORDER BY id DESC LIMIT 3
     )`
  ).run()

  logAudit({ action: 'app.seeded_demo_data', entity: 'settings', newValue: { products: count, sales } })
  return { products: count, sales }
}
