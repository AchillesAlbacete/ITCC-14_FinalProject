# Freight-Flow Express — Lab Demo Guide (Tuesday, 2026-11-24)

## 🚀 Quick Start (60 seconds)

```bash
cd backend
npm install          # (already done, skip if complete)
npm run start:memory # Starts on http://localhost:3000 (no MongoDB needed!)
```

**Expected output:**
```
🧪 Using an in-memory MongoDB (data is discarded on exit)
🌱 Seeded sample data: ...
🚀 Freight-Flow Express running at http://localhost:3000
```

Open **http://localhost:3000** in a browser → you see the login page immediately.

---

## 🎭 Demo User Roles & Quick Links

| Role | Email | Password | Home Page | URL |
| --- | --- | --- | --- | --- |
| **Customer** | `maria.santos@email.com` | any | Booking | `/booking.html` |
| **Manager** | (staff 1) | any | Payments | `/payments.html` |
| **Courier** | (staff 5) | any | Deliveries | `/courier.html` |
| **CSR** | (staff 8) | any | Complaints | `/complaints.html` |

**Shortcut:** Use the **Customer | Manager | Courier | CSR** demo buttons on the login page (no password needed).

---

## 📋 Lab Demo Checklist

### 1. **Frontend (All 9 pages exist and work)**
- [ ] Open `http://localhost:3000` → see login page
- [ ] Click "Customer (Maria)" button → navigate to `booking.html`
- [ ] Verify sidebar navigation works (Booking, Shipments, Profile, etc.)
- [ ] Switch roles using top-bar role picker
- [ ] All page titles load without errors

### 2. **Backend API (All endpoints respond)**
Open `http://localhost:3000/api/customers` to verify real data:
- [ ] `/api/health` returns `{ status: "ok" }`
- [ ] `/api/customers` lists 8 seeded customers (Retail, E-Commerce, Non-Profit)
- [ ] `/api/bookings` lists 10 seeded bookings
- [ ] `/api/parcels` lists parcels with `FF-TRK-XXXXXX` tracking codes
- [ ] `/api/payments` shows 1:1 payment-to-booking mapping

### 3. **1:1 Booking:Payment Workflow**
In browser console (F12) on `booking.html`:
```javascript
// Create a new booking, pay for it, verify status changes
// (The booking.html form does this automatically)
```

### 4. **Business Rules (409 Conflict Tests)**
Use Postman Collection (`docs/FreightFlow_Postman_Collection.json`):
- [ ] Try to create a second payment for the same booking → `409 Conflict`
- [ ] Try to delete a branch with active bookings → `409 Conflict`
- [ ] Try to modify a `Delivered` parcel → `409 Conflict`

### 5. **Parcel Lifecycle (Sequential Status Updates)**
On `courier.html`, assign yourself to a parcel and advance its status:
- [ ] Pending → Booked ✓
- [ ] Booked → In Transit ✓
- [ ] In Transit → Out for Delivery ✓
- [ ] Out for Delivery → Delivered ✓

### 6. **Postman Collection Import**
1. Open **Postman**
2. **File** → **Import** → Select `docs/FreightFlow_Postman_Collection.json`
3. Verify `baseUrl` is set to `http://localhost:3000/api`
4. Test a few requests (e.g., GET `/api/customers`, POST `/api/bookings`)

---

## 🛠️ Troubleshooting

### **Port 3000 already in use:**
```bash
# Change port:
PORT=4000 npm run start:memory
# Then open http://localhost:4000
```

### **MongoDB connection errors (you don't need MongoDB!):**
Just use `npm run start:memory` — it auto-falls back to in-memory mode.

### **Restarting with fresh data:**
```bash
# Kill the server and restart
npm run start:memory  # (data is discarded on exit automatically)
```

---

## 📁 Demo File Structure

```
Freight-Flow Express/
├── frontend/                        # 9 pages (all present, zero conflict markers)
│   ├── index.html                   # Login/Register entry point
│   ├── booking.html                 # Create booking + 1:1 payment + tracker
│   ├── payments.html                # Manager payment ledger + void flow
│   ├── dashboard.html               # Manager dashboard + KPIs
│   ├── admin-network.html           # Branches & staff CRUD
│   ├── courier.html                 # Courier delivery queue
│   ├── complaints.html              # CSR complaint desk
│   ├── profile.html                 # Customer profile
│   ├── shipments.html               # My parcels + complaint modal
│   ├── js/api.js                    # Shared API client, session, toast notifications
│   └── css/ff.css                   # Design system (Navy, Royal Blue, semantic badges)
│
├── backend/                         # Node.js + Express + MongoDB
│   ├── server.js                    # Startup, MongoDB connection, static hosting
│   ├── models/index.js              # 11 entities: CUSTOMER, BOOKING, PAYMENT, PARCEL, etc.
│   ├── routes/                      # API endpoints: customers, bookings, payments, parcels, etc.
│   ├── seed.js                      # Cagayan de Oro seeded data
│   └── package.json                 # Dependencies (Express, Mongoose, CORS, etc.)
│
├── docs/
│   ├── openapi.yaml                 # OpenAPI 3.0.3 specification
│   └── FreightFlow_Postman_Collection.json  # Pre-built Postman Collection
│
└── README.md                        # Full documentation (updated 2026-11-23)
```

---

## 🎯 Key Features Demonstrated

✅ **Polymorphic Customers:** Retail, E-Commerce, Non-Profit with subtype attributes  
✅ **1:1 Bookings:Payments:** Automatic status transitions, voiding with rollback  
✅ **Unique Parcel Tracking:** Auto-generated `FF-TRK-XXXXXX` codes  
✅ **Sequential Parcel Lifecycle:** Pending → Booked → In Transit → Out for Delivery → Delivered  
✅ **Business Rule Guards:** HTTP 409 Conflict for all constraints  
✅ **9 Role-Based Frontend Pages:** Responsive sidebar navigation, role switcher  
✅ **Full REST API:** All CRUD endpoints with OpenAPI contract  
✅ **Zero-Crash Demo Mode:** Automatic in-memory fallback, never crashes  
✅ **Seeded Cagayan de Oro Data:** 4 branches, 9 staff, 8 customers, 10 bookings, 10+ parcels, complaints  

---

## 👥 Team & Attribution

- **Achilles A. Albacete** — Bookings & Payments, Full-Stack Integration
- **Dwayne B. Delos Santos** — Parcels & Complaints
- **Joshua** — Customers & Auth
- **Harry Cinco** — Branches & Staff

🚀 Generated with [Claude Code](https://claude.com/claude-code)
