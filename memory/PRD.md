# TryGo — PRD

## Original problem statement
TryGo ("Shift your Load" tagline per user choice; logo provided) — multi-tenant logistics & fleet management mobile app for Tamil Nadu. Roles: Super Admin, Shipper, Driver/Lorry Owner. Manual admin dispatch by default, with an admin toggle for an automated commission marketplace. Driver compliance (DL, RC, Permit, Insurance, FC + expiry) using an in-app scanner, GPS device ID binding with QR scan, an admin verification console with GPS ping and approve/reject, an expiry guard, a regulated fare engine, SOS, SMS alerts, Razorpay payments & wallet, maps tracking, and English/Tamil i18n.

## User choices
- Sign-in: phone + password, with OTP at registration through own SMS provider (Twilio). Demo OTP is shown on screen when SMS is not connected.
- SMS: Twilio. Razorpay: test mode. Google Maps: not yet, so the app uses a basic setup. Tagline: "Shift your Load".
- User skipped entering keys for now.

## Architecture
- Expo Router app (Android/iOS/web), FastAPI (`/api`), MongoDB. Platform constraints replaced Vite/Capacitor/Neon.
- Backend modules: core.py (auth/JWT/bcrypt, SMS, object storage, fare engine, cities), routes_auth, routes_compliance, routes_loads, routes_admin, routes_payments.
- Collections: platform_settings, fare_rules, users, vehicles, loads, payments_ledger, sms_logs, otp_codes, phone_verifications, login_attempts, files, notifications, sos_alerts, webhook_events.
- Emergent Object Storage holds document scans. Razorpay uses Checkout.js on web and a hosted checkout page in the in-app browser on native.

## Implemented (Dec 2026)
- Splash, login, register with OTP, forgot password; EN/Tamil switcher.
- Role tabs: Shipper/Driver get Home, Loads, Wallet, Profile; Admin gets Home, Dispatch, Verify, Profile.
- Shipper: book a load with live fare quote, load detail, pay advance/balance (Razorpay), GST invoice, delivery OTP, SOS, cancel.
- Driver: online/offline toggle with live GPS, compliance scanner and upload, GPS QR scan, read-only board in manual mode, Book Now in auto mode, trip stepper, OTP delivery, wallet and payouts.
- Admin: stats, SOS monitor, dispatch/assign with SMS, verification queue and review (zoomable docs, GPS ping, approve/reject with reason), settings (mode toggle with confirm, commission, advance %, fare rules, integration status, expiry check), SMS logs.
- Background expiry guard every 6h: 15-day warnings, auto-suspension on expiry.

## Mocked / pending
- GPS ping is simulated (provider APIs are not linked).
- SMS is logged only until Twilio keys are added.
- Distances are city haversine × 1.3 until a Google Maps key is added.
- Payments return 503 until Razorpay keys are added.

## Backlog
- P0: add Twilio + Razorpay keys and run real tests.
- P1: Google Maps (Places, Directions, live map), real GPS provider telemetry APIs, localized server notifications.
- P1: POD photo at delivery.
- P2: desktop sidebar layout, rating drivers, GSTIN in invoices, admin payout settlement UI.
