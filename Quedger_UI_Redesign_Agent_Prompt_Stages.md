# Quedger UI Redesign --- Agent Implementation Prompt Pack

## Purpose

Implement the approved Quedger redesign in the existing application,
matching the editable Figma design as closely as possible across desktop
and mobile.

**Figma file:** https://www.figma.com/design/HURWLUauoo5FFX4pCvrJme

**Project:** `vitexcore/Quedger`

**Current stack:** React, TypeScript, Vite, Tailwind CSS, Node.js
backend and the existing shared package.

This is a UI redesign of a working product. It is **not** a rebuild,
backend rewrite, feature expansion, or permission to change business
logic.

------------------------------------------------------------------------

# Rules that apply to every stage

Paste these rules into the agent's context before starting. They remain
in force for all stages.

1.  Read the repository's `README` and project instructions first.
    Inspect the package structure, current routes, components, API
    clients, authentication/session handling, shared types, styles, and
    test scripts before editing anything.
2.  Treat the existing application as the source of truth for behaviour
    and the Figma file as the source of truth for visual design. When a
    Figma visual implies behaviour that the existing app does not
    support, preserve the existing behaviour and do not invent a
    feature.
3.  Use the existing React + TypeScript + Vite architecture, installed
    dependencies, routing, state management, API clients, validation,
    and component conventions. Do not replace libraries or introduce a
    new architecture without proving it is necessary.
4.  Preserve all existing API contracts, backend code, database schema,
    authentication, authorization, Paystack integration, payment
    verification, webhook behaviour, QR checkout flow, inventory
    calculations, order lifecycle, and business rules. Do not edit
    backend or shared business logic just to make a UI mockup easier.
5.  Do not use hardcoded demo metrics, fake customer records, fabricated
    payment statuses, fake charts, or sample products in production
    screens. Display values from existing APIs. Use the app's existing
    empty, loading, error, and no-data states when data is unavailable.
6.  Keep order status and payment status distinct. Payment status must
    continue to come from the existing verified payment flow; never mark
    an order paid from a client-side action.
7.  The AI assistant remains read-only. It may display answers based on
    authorised store data, but must not gain tools or permissions to
    create, edit, delete, or modify products, stock, orders, payments,
    or settlement details.
8.  Keep public storefront/customer access separate from authenticated
    merchant access. Do not expose merchant records, private endpoints,
    secrets, API keys, or another merchant's data.
9.  Preserve the current Naira defaults and existing currency/date
    formatting rules. Do not change pricing, tax, settlement, or payment
    calculations.
10. Match the Figma design's layout, spacing, typography, colours,
    borders, radii, card hierarchy, navigation, and responsive
    behaviour. Do not substitute a different visual direction or add
    decorative effects not present in the design.
11. Use accessible semantic HTML, keyboard-operable controls, visible
    focus states, readable contrast, labels for inputs, and appropriate
    screen-reader names. Do not use clickable `div` elements when a
    button or link is appropriate.
12. Do not remove working functionality because it is not visible in a
    screenshot. Existing actions, filters, dialogs, forms,
    confirmations, pagination, and error handling must continue to work.
13. Do not add unnecessary dependencies. Prefer existing icons,
    components, utilities, and styling conventions.
14. Do not commit, push, deploy, change production environment
    variables, or perform destructive database operations. The developer
    will review and commit manually.
15. After each stage, run the relevant checks and report exact commands
    and results. Never claim a test passed if it was not run. Clearly
    separate pre-existing failures from regressions introduced by your
    changes.
16. Before finishing a stage, inspect the Git diff and ensure only files
    relevant to that stage changed. Do not leave debug code, temporary
    fixtures, or unrelated formatting changes.

## Figma reference and visual direction

Use the **new redesign screens** on the `Quedger UI` page, not the
archived original concepts:

-   `REDESIGN 01 • Dashboard / Desktop`
-   `REDESIGN 02 • Products / Desktop`
-   `REDESIGN 03 • Orders / Desktop`
-   `REDESIGN 04 • Transactions / Desktop`
-   `REDESIGN 05 • QR Checkout / Desktop`
-   `REDESIGN 06 • AI Assistant / Desktop`
-   `REDESIGN 07 • Settings / Desktop`
-   `REDESIGN 08 • Dashboard / Mobile`

Visual system: - Inter typography. - Blue primary accent, approximately
`#0284C7`. - Pale blue accent surfaces, approximately `#E0F2FE`. - Light
canvas `#F8FAFC` and white surfaces. - Slate text `#0F172A` and muted
slate `#64748B`. - Subtle borders `#E2E8F0`. - Rounded cards and
controls, restrained shadows (only where the Figma shows them), clean
spacing and a calm merchant-focused interface. - Preserve the
application's existing light/dark theme support. The Figma variables
include Light and Dark values; implement the corresponding theme tokens
without breaking the existing theme switch or persistence.

The Figma file is editable. Inspect the frames directly, including
component dimensions, layout, and spacing. Do not rely only on this
written description. If the agent cannot access Figma, stop and ask for
exported screenshots or design access rather than guessing.

------------------------------------------------------------------------

# Stage 0 --- Repository audit and implementation plan

### Prompt to agent

You are preparing to implement an approved UI redesign for Quedger. Do
not edit files yet.

Read the repository README and all project-specific agent instructions.
Map the frontend architecture, route definitions, page components,
shared layout, reusable components, styling and theme system, API
client, authentication/session flow, and test/build commands.

Inspect these current product areas and identify the existing components
and data sources used by each:

1.  Dashboard
2.  Products
3.  Orders
4.  Transactions
5.  QR Checkout / public storefront entry points
6.  AI Assistant
7.  Store Settings and merchant settlement setup

Open the Figma file and inspect all eight `REDESIGN` frames listed in
the specification. Compare each frame with the current implementation.

Produce an implementation map with: - Existing route and page component
for each screen. - Existing API hooks/functions and data types used by
each screen. - Existing reusable components that should be retained. -
UI components that need to be created or restyled. - Existing responsive
breakpoints and theme mechanism. - Forms, dialogs, tables, filters,
loading states, empty states, and error states that must be preserved. -
Any mismatch between the Figma concept and the actual product behaviour.

Run the current baseline frontend tests, lint/type checks, and
production build where available. Record exact results. Inspect the
backend test scripts and existing known environment requirements, but do
not alter the backend.

Return a concise, staged implementation plan with likely files to change
and risks. Do not write code, change dependencies, or modify the
repository in this stage.

### Stage 0 acceptance criteria

-   The current architecture and routes are documented accurately.
-   All Figma frames have been inspected.
-   Existing behaviours and data sources are mapped.
-   Baseline checks and failures are recorded.
-   No files have been modified.

------------------------------------------------------------------------

# Stage 1 --- Design tokens, app shell, navigation and responsive foundation

### Prompt to agent

Implement the shared visual foundation for the approved Quedger
redesign. Follow the Figma file exactly.

Before coding, re-open the Figma desktop and mobile frames and inspect
the current app shell. Implement only the shared foundation in this
stage.

Tasks:

1.  Define reusable design tokens for:

    -   Primary blue and its hover/active states.
    -   Pale blue accent surfaces.
    -   Light and dark page backgrounds.
    -   Surface/card backgrounds.
    -   Primary and muted text.
    -   Borders and dividers.
    -   Success, warning, danger and informational states.
    -   Spacing, radii, typography sizes and control heights.

2.  Use Inter consistently. Reuse an existing local font or existing
    font-loading method if present. Avoid adding a new font dependency
    if the project already has an equivalent.

3.  Implement or refactor the authenticated merchant app shell:

    -   Brand area and store/account switcher if supported by the
        current app.
    -   Sidebar navigation with the actual existing routes.
    -   Clear active-route state.
    -   Appropriate icons from the project's existing icon library.
    -   User/account area and existing sign-out behaviour.
    -   Existing responsive navigation pattern for small screens.

4.  Match the Figma's spacing, widths, card styling, borders, radii and
    typography. Do not add gradients, glowing effects, unnecessary
    animation, or visual clutter.

5.  Preserve the current light/dark theme behaviour. Connect the new
    tokens to the existing theme mechanism. Do not create a second
    independent theme state.

6.  Ensure the app shell works at desktop, tablet and phone widths. At
    small widths, prevent horizontal overflow and ensure navigation does
    not cover page content.

7.  Build or refactor shared primitives only where useful: page heading,
    card, button, input, status badge, metric card, table wrapper,
    loading state, empty state and error state. Preserve existing
    component behaviour and accessibility.

Do not redesign individual page contents yet, except for the minimum
changes needed to verify the shell. Do not change API calls, business
logic, route guards, backend or shared data contracts.

### Stage 1 acceptance criteria

-   Shared shell matches the Figma visual direction.
-   All existing merchant routes remain reachable.
-   Active navigation is correct.
-   Light and dark themes both work.
-   Responsive navigation works without clipping or horizontal overflow.
-   Existing authentication and sign-out behaviour is unchanged.
-   Frontend lint/type checks, tests and production build pass, or any
    pre-existing failures are clearly documented.

------------------------------------------------------------------------

# Stage 2 --- Dashboard and product inventory

### Prompt to agent

Implement the Figma dashboard and Products screens using the real data
sources and behaviours already present in Quedger.

## Dashboard

Match `REDESIGN 01 • Dashboard / Desktop` and
`REDESIGN 08 • Dashboard / Mobile`.

Implement: - Page heading and existing primary action. - Metric cards
for sales today, completed orders, active products and low-stock
products, using the exact existing API definitions and calculations. -
Sales analytics panel using actual returned time-series data and
existing date-range behaviour. - Inventory alerts using the real
low-stock threshold and existing inventory data. - Recent orders table
using actual order records. - Quick actions that navigate to existing
product, QR checkout and AI assistant routes.

Rules: - Never invent values or calculate revenue differently from the
backend. - Do not treat pending or unverified payments as completed
revenue. - Do not fabricate chart points when the API returns no data. -
Keep existing date range, filters, refresh behaviour and error states. -
If a metric is unavailable, show an honest unavailable/empty state
rather than a fake zero unless zero is the actual API result.

## Products

Match `REDESIGN 02 • Products / Desktop`.

Implement: - Product page heading and Add Product action. - Search and
existing filters. - Total products, low-stock products and out-of-stock
summaries, only where supported by current data. - Product inventory
table with product name, status, price, current stock, last updated and
existing actions. - Existing add/edit/archive flows and validation. -
Existing image upload, category, stock threshold and other product
fields if currently supported. - Responsive table or mobile card
treatment consistent with the design.

Rules: - Preserve current product schema and API payloads. - Preserve
stock calculations and low-stock threshold logic. - Do not invent
product statuses or change archive semantics. - Do not silently discard
form fields that currently exist. - Confirm destructive actions through
the existing confirmation pattern.

### Stage 2 acceptance criteria

-   Dashboard and product screens visually match their Figma frames.
-   All figures and rows come from real authorised API responses.
-   Search, filters, actions and forms still work.
-   Loading, empty and error states are present.
-   Mobile layouts are usable.
-   No backend, database, payment or inventory business logic was
    changed.

------------------------------------------------------------------------

# Stage 3 --- Orders and transactions

### Prompt to agent

Implement the Figma Orders and Transactions screens. These are separate
product concepts and must remain separate in the UI and data handling.

## Orders

Match `REDESIGN 03 • Orders / Desktop`.

Implement: - Page heading. - Search by the fields supported by the
existing API. - Existing order status filter(s). - Orders table with
reference, customer, order status, total and date. - Existing order
detail view and supported fulfilment actions. - Pagination or load-more
behaviour if currently supported. - Mobile responsive layout.

Preserve the actual order lifecycle. Do not introduce new order statuses
or change when an order is considered confirmed, cancelled or expired.

## Transactions

Match `REDESIGN 04 • Transactions / Desktop`.

Implement: - Page heading. - Search and existing payment-status
filters. - Verified payments, pending payments and payment volume
metrics only if the current API provides those exact concepts. - Payment
history table with order reference, payment status, amount, created date
and paid date. - Existing transaction detail or reference navigation. -
Existing pagination and date filtering. - Clear loading, empty and error
states.

Critical payment rules: - Keep order status separate from payment
status. - Payment status must come from the existing
server-side/provider verification flow. - Do not mark transactions as
paid from a UI interaction. - Do not trigger refunds, retries, reversals
or settlement changes unless those actions already exist and are
explicitly supported by the current product. - Do not expose provider
secrets or sensitive payment details.

### Stage 3 acceptance criteria

-   Orders and Transactions remain separate routes and screens.
-   Each screen displays the correct source data.
-   Status labels accurately reflect the underlying records.
-   Existing details, filters and supported actions still work.
-   No payment or order lifecycle logic has changed.

------------------------------------------------------------------------

# Stage 4 --- QR Checkout, storefront and AI Assistant

### Prompt to agent

Implement the Figma QR Checkout and AI Assistant screens. Preserve the
current customer checkout and assistant permissions exactly.

## QR Checkout

Match `REDESIGN 05 • QR Checkout / Desktop`.

Inspect the current QR checkout and public storefront implementation
before editing. The design includes: - Store link panel. - Copy link
action. - Open storefront action. - Existing QR presentation, if the
application currently generates or exposes one. - Short explanation of
the real customer checkout flow.

Rules: - Use the real store slug and URL generation logic. Do not
hardcode `your-store` or a fake production URL. - Copy must copy the
actual current storefront URL. - Open storefront must navigate to the
correct public store. - Do not create a fake QR image. If the current
product generates a QR, render that existing generated QR. If not,
preserve the existing supported behaviour and report the gap instead of
inventing a QR-generation feature. - Preserve the public/customer
checkout route, cart, order creation and Paystack flow. - Do not imply
that Quedger holds customer or merchant funds.

## AI Assistant

Match `REDESIGN 06 • AI Assistant / Desktop`.

Implement: - Read-only status notice. - Existing date range/context
controls if supported. - Suggested questions that use the current
assistant request format. - Existing conversation history and message
composer. - Loading, response, timeout and error states. - A concise
context panel describing only data the assistant is actually authorised
to access.

Critical assistant rules: - The assistant remains read-only. - Do not
add tools or endpoints that create, edit or delete products, adjust
stock, alter orders, change payment status or change settlement
details. - Do not bypass authentication or tenant/store scoping. - Do
not display another merchant's data. - Do not make the interface imply
that a payment was verified simply because the assistant says so. - Keep
API keys and provider credentials server-side.

### Stage 4 acceptance criteria

-   QR actions use the real store URL and existing QR functionality.
-   Customer checkout remains unchanged.
-   AI conversations still use the existing backend endpoint and
    payload.
-   Read-only restrictions remain intact.
-   No fake QR, fake conversation, fake assistant result or new
    privileged tool has been introduced.

------------------------------------------------------------------------

# Stage 5 --- Store settings, forms and account states

### Prompt to agent

Implement the Figma Store Settings screen and ensure all existing
settings and account states remain available.

Match `REDESIGN 07 • Settings / Desktop`.

Inspect the existing settings implementation first. Identify all current
sections, forms, validation rules, save operations and account states.

Implement the redesigned settings layout while preserving all supported
fields and actions, including where applicable: - Store profile and
public store identity. - Store slug and storefront URL. - Business
address and contact information. - Currency and existing preferences. -
Checkout-related settings. - Merchant settlement setup/status.

Rules: - Do not remove settings that are present in the current product
just because they are not visible in the Figma concept. - Do not invent
editable fields or claim a setting is saved when no existing endpoint
supports it. - Preserve validation, server error messages, loading
indicators and success feedback. - Keep settlement setup separate from
storefront profile editing. - Never expose bank account details or
provider credentials unnecessarily. - Preserve the existing account
permission checks.

### Stage 5 acceptance criteria

-   Settings match the Figma hierarchy and styling.
-   Every existing supported setting remains accessible.
-   Save actions persist through existing APIs.
-   Validation and error feedback are clear.
-   Settlement status is accurate and not fabricated.

------------------------------------------------------------------------

# Stage 6 --- Responsive polish, accessibility and visual QA

### Prompt to agent

Perform a full visual and functional QA pass across the implemented
Quedger redesign. Do not add new product features.

Compare the running application with every relevant Figma frame at
matching viewport dimensions.

Test at minimum: - Desktop: 1440 × 960. - Tablet: approximately 768 px
wide. - Mobile: 390 × 844. - A narrow phone width around 360 px.

Inspect: - Sidebar and mobile navigation. - Page headers and action
placement. - Metric card wrapping. - Chart sizing and labels. - Tables
and mobile alternatives. - Forms, dialogs, dropdowns and date
controls. - Empty, loading and error states. - Light and dark themes. -
Long product names, long customer names, large Naira amounts and long
references. - Keyboard navigation, focus states, labels and
screen-reader names. - Horizontal overflow, clipped content and
overlapping fixed navigation.

Fix visual mismatches against Figma. Do not use screenshots as a reason
to replace live data with hardcoded values.

Run the available frontend tests, lint, TypeScript checks and production
build. Run backend tests only with the required test database and
environment correctly configured. Do not misreport database setup
failures as application test passes.

Review the final Git diff and confirm: - No unintended backend
changes. - No database schema or migration changes. - No API contract
changes. - No authentication or authorization changes. - No payment,
webhook, QR checkout, order, stock or assistant permission changes. - No
secrets, temporary files or debug logging. - No commits, pushes or
deployments.

Return a final QA report listing: 1. Screens completed. 2. Figma
mismatches fixed. 3. Functional flows tested. 4. Exact commands run and
results. 5. Any remaining issues or blocked tests. 6. Files changed and
confirmation that backend/business logic were preserved.

### Stage 6 acceptance criteria

-   Desktop, tablet and mobile layouts are usable.
-   Visuals closely match the Figma references.
-   Existing application flows still work.
-   Accessibility and theme checks are complete.
-   All checks are reported honestly.
-   No deployment or commit has been performed.

------------------------------------------------------------------------

# Final instruction to the coding agent

Work through the stages in order. Do not skip ahead or combine stages to
save time.

At the beginning of each stage: 1. Read the relevant source files again.
2. Check the current Git status and preserve unrelated user changes. 3.
Inspect the matching Figma frame. 4. State the exact files you intend to
modify and why.

At the end of each stage: 1. Run the relevant tests and build checks. 2.
Review the diff. 3. Report what changed, what passed, what failed and
what remains. 4. Stop and wait for approval before starting the next
stage.

**The goal is to make the existing Quedger product look and feel like
the approved Figma design without breaking or weakening any working
feature. Visual fidelity matters, but correctness, security, payment
integrity and existing business behaviour take priority.**
