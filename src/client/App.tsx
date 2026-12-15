import { useState } from 'react';
import { Radio, Activity, KeyRound, SlidersHorizontal } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import StatusPage from './pages/StatusPage';
import TokenPage from './pages/TokenPage';
import RulesPage from './pages/RulesPage';

type TabType = 'status' | 'settings' | 'rules';

const navItems = [
  { id: 'status' as TabType, label: 'Status', icon: Activity },
  { id: 'settings' as TabType, label: 'Settings', icon: KeyRound },
  { id: 'rules' as TabType, label: 'Rules', icon: SlidersHorizontal },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabType>('status');

  return (
    <div className="flex min-h-screen flex-col bg-background font-sans text-foreground antialiased">
      {/* Top App Header */}
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
          <div className="flex items-center gap-2">
            <Radio className="size-5 text-foreground" aria-hidden="true" />
            <h1 className="text-xl font-semibold tracking-tight text-foreground">NekoFM</h1>
          </div>
        </div>
      </header>

      {/* Primary Line Tab Navigation */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as TabType)}
        className="flex flex-1 flex-col gap-0"
      >
        <nav aria-label="Primary console navigation" className="border-b border-border bg-background">
          <div className="mx-auto max-w-5xl px-6">
            <TabsList
              variant="line"
              className="h-auto w-full justify-start gap-6 overflow-x-auto rounded-none bg-transparent p-0"
            >
              {navItems.map((tab) => {
                const Icon = tab.icon;
                return (
                  <TabsTrigger
                    key={tab.id}
                    value={tab.id}
                    className="flex-none cursor-pointer gap-2 rounded-none border-b-2 border-transparent px-0 py-4 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground data-active:border-primary data-active:text-foreground after:hidden"
                  >
                    <Icon className="size-4" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </div>
        </nav>

        <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-6 py-8">
          <TabsContent value="status" className="mt-0">
            <StatusPage />
          </TabsContent>
          <TabsContent value="settings" className="mt-0">
            <TokenPage />
          </TabsContent>
          <TabsContent value="rules" className="mt-0">
            <RulesPage />
          </TabsContent>
        </main>
      </Tabs>
    </div>
  );
}
