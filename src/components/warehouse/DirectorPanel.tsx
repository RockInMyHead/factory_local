import { FormEvent, useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthStore } from '@/store/authStore';
import { toast } from 'sonner';

interface CompanyRow {
  id: number;
  name: string;
  employees: {
    id: number;
    login: string;
    role: string;
    permissions: string[];
  }[];
}

export const DirectorPanel = ({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
}) => {
  const token = useAuthStore((s) => s.token);
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(null);
  const [companyName, setCompanyName] = useState('');
  const [employeeLogin, setEmployeeLogin] = useState('');
  const [employeePassword, setEmployeePassword] = useState('');
  const [employeePermissions, setEmployeePermissions] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!open || !token) return;
    const load = async () => {
      try {
        const res = await fetch('/api/companies', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error('Не удалось получить данные');
        const data = await res.json();
        setCompanies(data.companies || []);
        setSelectedCompanyId((prev) => prev ?? data.companies?.[0]?.id ?? null);
      } catch (error) {
        toast.error(String(error instanceof Error ? error.message : 'Ошибка'));
      }
    };
    load();
  }, [open, token, refreshKey]);

  const handleCreateCompany = async () => {
    if (!token || !companyName.trim()) return;
    try {
      const res = await fetch('/api/companies', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: companyName }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Не удалось создать компанию');
      }
      toast.success('Компания создана');
      setCompanyName('');
      setRefreshKey((key) => key + 1);
    } catch (error) {
      toast.error(String(error instanceof Error ? error.message : 'Ошибка'));
    }
  };

  const handleAddEmployee = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !selectedCompanyId) return;
    if (!employeeLogin.trim() || !employeePassword.trim()) {
      toast.error('Логин и пароль обязательны');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          login: employeeLogin,
          password: employeePassword,
          companyId: selectedCompanyId,
          permissions: employeePermissions
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось добавить сотрудника');
      }
      toast.success('Сотрудник добавлен');
      setEmployeeLogin('');
      setEmployeePassword('');
      setEmployeePermissions('');
      setRefreshKey((key) => key + 1);
    } catch (error) {
      toast.error(String(error instanceof Error ? error.message : 'Ошибка'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl bg-slate-950 text-slate-100">
        <DialogHeader>
          <DialogTitle>Управление компаниями</DialogTitle>
          <DialogDescription>
            Создавайте компании, назначайте сотрудников и задавайте права для каждой учётной записи.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="space-y-5">
            <div className="space-y-2">
              <Label className="text-sm" htmlFor="company-name">
                Новая компания
              </Label>
              <div className="flex gap-2">
                <Input
                  id="company-name"
                  value={companyName}
                  onChange={(event) => setCompanyName(event.target.value)}
                  placeholder="Название"
                />
                <Button onClick={handleCreateCompany} disabled={!companyName.trim()}>
                  Создать
                </Button>
              </div>
            </div>

            <form onSubmit={handleAddEmployee} className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="employee-login">Логин</Label>
                  <Input
                    id="employee-login"
                    value={employeeLogin}
                    onChange={(event) => setEmployeeLogin(event.target.value)}
                    placeholder="ivanov"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="employee-password">Пароль</Label>
                  <Input
                    id="employee-password"
                    type="password"
                    value={employeePassword}
                    onChange={(event) => setEmployeePassword(event.target.value)}
                    placeholder="••••••"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="employee-company">Компания</Label>
                <select
                  id="employee-company"
                  className="w-full rounded-lg border border-slate-800 bg-slate-800/40 px-3 py-2 text-sm text-slate-100"
                  value={selectedCompanyId ?? ''}
                  onChange={(event) => setSelectedCompanyId(Number(event.target.value) || null)}
                >
                  <option value="" disabled>
                    Выберите компанию
                  </option>
                  {companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="employee-permissions">Права (через запятую)</Label>
                <Input
                  id="employee-permissions"
                  value={employeePermissions}
                  onChange={(event) => setEmployeePermissions(event.target.value)}
                  placeholder="view_warehouse,scan_qr"
                />
              </div>
              <Button type="submit" disabled={loading || companies.length === 0}>
                {loading ? 'Сохраняем…' : 'Добавить сотрудника'}
              </Button>
            </form>
          </div>
          <div className="space-y-3">
            <p className="text-sm text-slate-300">Компании и сотрудники</p>
            <div className="max-h-[320px] space-y-3 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900/70 p-3">
              {companies.length === 0 && (
                <p className="text-sm text-slate-400">Пока нет компаний</p>
              )}
              {companies.map((company) => (
                <div key={company.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <div className="flex items-center justify-between">
                    <p className="font-medium">{company.name}</p>
                    <p className="text-xs text-slate-400">
                      {company.employees.length} сотрудник{company.employees.length === 1 ? '' : 'ов'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs text-slate-300">
                    {company.employees.length === 0 && <span>Нет сотрудников</span>}
                    {company.employees.map((employee) => (
                      <span
                        key={employee.id}
                        className="rounded-full border border-slate-800 bg-slate-800/60 px-3 py-1"
                      >
                        {employee.login} • {employee.role}
                        {employee.permissions.length > 0 && ` (${employee.permissions.join(', ')})`}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter className="pt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Закрыть
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
