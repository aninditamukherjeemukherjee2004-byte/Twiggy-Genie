import { AuthPanel } from "./components/AuthPanel.jsx";
import { CartPanel } from "./components/CartPanel.jsx";
import { ChatPanel } from "./components/ChatPanel.jsx";
import { OrderPanel } from "./components/OrderPanel.jsx";
import { ProfilePanel } from "./components/ProfilePanel.jsx";
import { AppProvider, useApp } from "./state.jsx";

function Workspace() {
  const { profile, error } = useApp();

  if (!profile) {
    return <AuthPanel />;
  }

  return (
    <div className="mx-auto max-w-6xl p-4">
      {error && (
        <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ChatPanel />
        </div>
        <div className="space-y-4">
          <ProfilePanel />
          <CartPanel />
          <OrderPanel />
        </div>
      </div>
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <Workspace />
    </AppProvider>
  );
}
