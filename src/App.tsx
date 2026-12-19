import { localWarehouse } from '@/lib/localWarehouse';
import ProductAdmin from './pages/ProductAdmin';
import ProductImport from './pages/ProductImport';
import Pricing from './pages/Pricing';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Component, Suspense, lazy, type ComponentType, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { CookieConsent } from "@/components/editorial/CookieConsent";
import { YandexMetrika } from "@/components/editorial/YandexMetrika";
import { HomeVisitTracker } from "@/components/editorial/HomeVisitTracker";
import { AdminRoute } from "@/components/auth/AdminRoute";
import { MaintenanceGate } from "@/components/auth/MaintenanceGate";
import { RouteSeo } from "@/components/seo/RouteSeo";
import { DirectorRoute } from "@/components/auth/DirectorRoute";
import Home from "./pages/Home.tsx";
import Maintenance from "./pages/Maintenance.tsx";

function lazyWithRetry<T extends ComponentType<Record<string, never>>>(
  loader: () => Promise<{ default: T }>,
  retries = 1,
  timeoutMs = 12000,
) {
  const withTimeout = () =>
    new Promise<{ default: T }>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Route chunk load timeout')), timeoutMs);
      loader().then(
        (module) => {
          window.clearTimeout(timeout);
          resolve(module);
        },
        (error) => {
          window.clearTimeout(timeout);
          reject(error);
        },
      );
    });

  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        return await withTimeout();
      } catch (error) {
        lastError = error;
        if (attempt < retries) {
          await new Promise((resolve) => window.setTimeout(resolve, 450));
        }
      }
    }
    throw lastError;
  });
}

const Index = lazyWithRetry(() => import("./pages/Index.tsx"));
const Admin = lazyWithRetry(() => import("./pages/Admin.tsx"));
const Account = lazyWithRetry(() => import("./pages/Account.tsx"));
const NotFound = lazyWithRetry(() => import("./pages/NotFound.tsx"));
const OnecConnect = lazyWithRetry(() => import("./pages/OnecConnect.tsx"));
const Login = lazyWithRetry(() => import("./pages/Login.tsx"));
const AdminLogin = lazyWithRetry(() => import("./pages/AdminLogin.tsx"));
const ResetPassword = lazyWithRetry(() => import("./pages/ResetPassword.tsx"));
const CookiePolicy = lazyWithRetry(() => import("./pages/CookiePolicy.tsx"));
const PersonalDataConsent = lazyWithRetry(() => import("./pages/PersonalDataConsent.tsx"));
const UserAgreement = lazyWithRetry(() => import("./pages/UserAgreement.tsx"));
const PrivacyPolicy = lazyWithRetry(() => import("./pages/PrivacyPolicy.tsx"));
const AdminWarehouseView = lazyWithRetry(() => import("./pages/AdminWarehouseView.tsx"));
const Employees = lazyWithRetry(() => import("./pages/Employees.tsx"));
const EmployeeTree = lazyWithRetry(() => import("./pages/EmployeeTree.tsx"));
const AuditLog = lazyWithRetry(() => import("./pages/AuditLog.tsx"));
const WarehouseMovements = lazyWithRetry(() => import("./pages/WarehouseMovements.tsx"));
const PublicItemView = lazyWithRetry(() => import("./pages/PublicItemView.tsx"));
const PrintConstructor = lazyWithRetry(() => import("./pages/PrintConstructor.tsx"));
const Actions = lazyWithRetry(() => import("./pages/Actions.tsx"));
const Tasks = lazyWithRetry(() => import("./pages/Tasks.tsx"));
const Receiving = lazyWithRetry(() => import("./pages/Receiving.tsx"));
const Inventory = lazyWithRetry(() => import("./pages/Inventory.tsx"));
const WarehouseTables = lazyWithRetry(() => import("./pages/WarehouseTables.tsx"));
const VirtualWarehouse = lazyWithRetry(() => import("./pages/VirtualWarehouse.tsx"));
const TerminalWifi = lazyWithRetry(() => import("./pages/TerminalWifi.tsx"));
const WarehouseMonitoring = lazyWithRetry(() => import("./pages/WarehouseMonitoring.tsx"));
const AiConnections = lazyWithRetry(() => import("./pages/AiConnections.tsx"));
const Documents = lazyWithRetry(() => import("./pages/Documents.tsx"));
const Production = lazyWithRetry(() => import("./pages/Production.tsx"));
const TrackerSolution = lazyWithRetry(() => import("./pages/TrackerSolution.tsx"));
const WarehouseSolution = lazyWithRetry(() => import("./pages/WarehouseSolution.tsx"));
const WarehouseStorageGuide = lazyWithRetry(() => import("./pages/WarehouseStorageGuide.tsx"));
const WarehouseArticles = lazyWithRetry(() => import("./pages/WarehouseArticles.tsx"));
const Demo = lazyWithRetry(() => import("./pages/Demo.tsx"));
const WarehouseShowcase = lazyWithRetry(() => import("./pages/WarehouseShowcase.tsx"));
const DemoChat = lazyWithRetry(() => import("./pages/DemoChat.tsx"));
const DemoScanAnalysis = lazyWithRetry(() => import("./pages/DemoScanAnalysis.tsx"));

const queryClient = new QueryClient();

const RouteFallback = () => (
  <div className="flex min-h-screen items-center justify-center bg-[#f4f7fb] px-5 text-center">
    <div className="rounded-3xl border border-white/70 bg-white/85 px-6 py-5 text-sm font-bold uppercase tracking-[0.18em] text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.08)]">
      Загрузка...
    </div>
  </div>
);

class RouteErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean; detail: string }> {
  state = { failed: false, detail: '' };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('Failed to load route', error);
    if (import.meta.env.DEV) this.setState({ detail: error instanceof Error ? error.message : String(error) });
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#f4f7fb] px-5 text-center">
          <div className="max-w-sm rounded-3xl border border-white/70 bg-white/90 px-6 py-5 shadow-[0_18px_40px_rgba(15,23,42,0.08)]">
            <p className="text-sm font-bold uppercase tracking-[0.18em] text-slate-700">Не удалось загрузить страницу</p>
            <p className="mt-2 text-sm text-slate-500">Обновите страницу. Если сайт был только что обновлен, браузер загрузит свежие файлы.</p>
            {import.meta.env.DEV && this.state.detail && <p className="mt-2 text-xs text-slate-500">{this.state.detail}</p>}
            <button
              type="button"
              className="mt-4 rounded-2xl bg-slate-950 px-4 py-2 text-xs font-bold uppercase tracking-[0.12em] text-white"
              onClick={() => window.location.reload()}
            >
              Обновить
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <RouteSeo />
        {!localWarehouse && <><YandexMetrika /><HomeVisitTracker /></>}
        <MaintenanceGate>
        <RouteErrorBoundary>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
            <Route path="/" element={localWarehouse ? <Navigate replace to="/app" /> : <Home />} />
            <Route path="/admin/product" element={localWarehouse ? <Navigate replace to="/admin/overview" /> : <AdminRoute><ProductAdmin /></AdminRoute>} />
            <Route path="/app/import" element={<ProtectedRoute><ProductImport /></ProtectedRoute>} />
            <Route path="/pricing" element={localWarehouse ? <Navigate replace to="/app" /> : <Pricing publicPage />} />
            <Route path="/app/pricing" element={localWarehouse ? <Navigate replace to="/app" /> : <ProtectedRoute><Pricing /></ProtectedRoute>} />
            {!localWarehouse && <>
            <Route path="/solutions/employee-tracking" element={<TrackerSolution />} />
            <Route path="/solutions/addressed-storage" element={<WarehouseSolution />} />
            <Route path="/solutions/warehouse-product-search" element={<WarehouseSolution />} />
            <Route path="/solutions/3d-warehouse-plan" element={<WarehouseSolution />} />
            <Route path="/guides/addressed-storage-start" element={<WarehouseStorageGuide />} />
            <Route path="/guides/warehouse-plan" element={<WarehouseArticles />} />
            <Route path="/guides/warehouse-labeling" element={<WarehouseArticles />} />
            <Route path="/guides/find-product-address-qr" element={<WarehouseArticles />} />
            <Route path="/guides/warehouse-map-or-wms" element={<WarehouseArticles />} />
            <Route path="/guides/pallet-accounting" element={<WarehouseArticles />} />
            <Route path="/guides/warehouse-movement-log" element={<WarehouseArticles />} />
            </>}
            <Route path="/maintenance" element={<Maintenance onRetry={async () => { window.location.assign('/'); }} />} />
            <Route path="/login" element={<Login />} />
            <Route path="/app/onec/connect" element={<ProtectedRoute preserveDestination><OnecConnect /></ProtectedRoute>} />
            <Route path="/admin/login" element={<AdminLogin />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/ai-connections" element={<ProtectedRoute permission="view_warehouse"><AiConnections /></ProtectedRoute>} />
            <Route path="/cookies" element={<CookiePolicy />} />
            <Route path="/legal/personal-data" element={<PersonalDataConsent />} />
            <Route path="/legal/terms" element={<UserAgreement />} />
            <Route path="/legal/privacy" element={<PrivacyPolicy />} />
            <Route path="/demo" element={localWarehouse ? <Navigate replace to="/app" /> : <Demo />} />
            <Route path="/warehouse-showcase" element={<WarehouseShowcase />} />
            <Route path="/demo/tables" element={<WarehouseTables demoMode />} />
            <Route path="/demo/constructor" element={<PrintConstructor demoMode />} />
            <Route path="/demo/chat" element={<DemoChat />} />
            <Route path="/demo/scan-analysis" element={<DemoScanAnalysis />} />
            <Route
              path="/admin/:section?"
              element={
                <AdminRoute>
                  <Admin />
                </AdminRoute>
              }
            />
            <Route
              path="/admin/warehouse/:companyId"
              element={
                <AdminRoute>
                  <AdminWarehouseView />
                </AdminRoute>
              }
            />
            <Route
              path="/employees"
              element={
                <DirectorRoute>
                  <Employees />
                </DirectorRoute>
              }
            />
            <Route
              path="/app"
              element={
                <ProtectedRoute permission="view_warehouse">
                  <Index />
                </ProtectedRoute>
              }
            />
            <Route
              path="/account"
              element={
                <ProtectedRoute>
                  <Account />
                </ProtectedRoute>
              }
            />
            <Route
              path="/constructor"
              element={
                <ProtectedRoute permission="view_warehouse">
                  <PrintConstructor />
                </ProtectedRoute>
              }
            />
            <Route
              path="/ai-chat"
              element={
                <ProtectedRoute permission="view_warehouse">
                  <Navigate to="/app?chat=1" replace />
                </ProtectedRoute>
              }
            />
            <Route
              path="/actions"
              element={
                <ProtectedRoute permission="view_warehouse">
                  <Actions />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tasks"
              element={
                <ProtectedRoute permission="view_warehouse">
                  <Tasks />
                </ProtectedRoute>
              }
            />
            <Route
              path="/warehouse-tables"
              element={
                <ProtectedRoute permission="view_warehouse">
                  <WarehouseTables />
                </ProtectedRoute>
              }
            />
            <Route
              path="/documents"
              element={
                <ProtectedRoute permission="view_warehouse">
                  <Documents />
                </ProtectedRoute>
              }
            />
            <Route
              path="/production"
              element={
                <ProtectedRoute permission="view_production">
                  <Production />
                </ProtectedRoute>
              }
            />
            {import.meta.env.VITE_SCLAD_TSD === 'true' && <Route path="/virtual-warehouse" element={
              <ProtectedRoute permission="view_warehouse"><VirtualWarehouse /></ProtectedRoute>
            } />}
            {import.meta.env.VITE_SCLAD_TSD === 'true' && <Route path="/tsd"  element={
              <ProtectedRoute permission="view_warehouse"><TerminalWifi /></ProtectedRoute>
            }/>}
            <Route
              path="/monitoring"
              element={
                <ProtectedRoute permission="view_warehouse">
                  <WarehouseMonitoring />
                </ProtectedRoute>
              }
            />
            <Route
              path="/employees/tree"
              element={
                <DirectorRoute>
                  <EmployeeTree />
                </DirectorRoute>
              }
            />
            <Route
              path="/audit"
              element={
                <DirectorRoute>
                  <AuditLog />
                </DirectorRoute>
              }
            />
            <Route
              path="/movements"
              element={
                <DirectorRoute>
                  <WarehouseMovements />
                </DirectorRoute>
              }
            />
            <Route
              path="/actions/receiving"
              element={
                <ProtectedRoute permission="view_warehouse">
                  <Receiving />
                </ProtectedRoute>
              }
            />
            <Route
              path="/actions/inventory"
              element={
                <ProtectedRoute permission="view_warehouse">
                  <Inventory />
                </ProtectedRoute>
              }
            />
            <Route path="/public/item/:id" element={<PublicItemView />} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
        {!localWarehouse && <CookieConsent />}
        </MaintenanceGate>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
