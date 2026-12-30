import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { AxiosError } from "axios";
import { ChevronLeft, ChevronRight, KeyRound, Pencil, Plus, Power, ShieldCheck, Trash2, UserCheck, UserRoundX, Users } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { uiLocale } from "@/i18n";
import { approveUser, createUser, deleteUser, getUsers, toggleUserStatus, updateUser, type UserFilters, type UserPage } from "@/shared/api/users";
import { useAuth } from "@/shared/context/AuthContext";
import { DEFAULT_CONFIG, DEFAULT_INITIAL_PASSWORD } from "@/shared/constants";
import { useDebounce } from "@/shared/hooks/useDebounce";
import type { UserRecord } from "@/shared/types";

const pageSize = 20;
const roles = { admin: "auth:administrator", member: "auth:member" };
type Editor = { kind: "create"; target?: never } | { kind: "edit" | "password"; target: UserRecord };
type Action = Editor | { kind: "toggle" | "approve" | "delete"; target: UserRecord };

function RoleSelect({ value, onChange, disabled, filter }: {
  value: string; onChange: (value: string) => void; disabled?: boolean; filter?: boolean;
}) {
  const { t } = useTranslation();
  return <Select value={value} onValueChange={onChange} disabled={disabled}>
    <SelectTrigger className="cyber-input" aria-label={t("auth:userRole")}><SelectValue /></SelectTrigger>
    <SelectContent className="cyber-dialog">
      {filter && <SelectItem value="all">{t("auth:allRoles")}</SelectItem>}
      {Object.entries(roles).map(([role, key]) => <SelectItem key={role} value={role}>{t(key)}</SelectItem>)}
    </SelectContent>
  </Select>;
}

function UserSummary({ version }: { version: number }) {
  const { t } = useTranslation();
  const [totals, setTotals] = useState<number[]>([]);
  useEffect(() => {
    let active = true;
    // Counts are global, independent of the filters and the current page.
    void Promise.all([
      getUsers({ limit: 1 }),
      getUsers({ role: "admin", limit: 1 }),
      getUsers({ is_active: false, limit: 1 }),
      getUsers({ approval_status: "pending", limit: 1 }),
    ])
      .then(pages => { if (active) setTotals(pages.map(page => page.total)); })
      .catch(() => { if (active) setTotals([]); });
    return () => { active = false; };
  }, [version]);

  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
    {[
      { label: "auth:totalUsers", icon: Users, color: "text-primary" },
      { label: "auth:admins", icon: ShieldCheck, color: "text-violet-700 dark:text-violet-400" },
      { label: "auth:pendingApprovalUsers", icon: UserCheck, color: "text-amber-600 dark:text-amber-400" },
      { label: "auth:disabledUsers", icon: UserRoundX, color: "text-destructive" },
    ].map(({ label, icon: Icon, color }, index) => (
      <div key={label} className="cyber-card flex items-center gap-3 p-4">
        <Icon className={`size-5 ${color}`} />
        <span className="text-sm text-muted-foreground">{t(label)}</span>
        <span className="ml-auto text-2xl font-bold tabular-nums">{totals[index] ?? "—"}</span>
      </div>
    ))}
  </div>;
}

export function UserManagement() {
  const { t } = useTranslation();
  const { user, refreshUser, logout } = useAuth();
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const search = useDebounce(query.trim(), DEFAULT_CONFIG.DEBOUNCE_DELAY);
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<UserPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = () => setVersion(v => v + 1);

  useEffect(() => {
    setFailed(false);
    setResult(null);
    if (query.trim() !== search) return;
    let active = true;
    const params: UserFilters = { skip: (page - 1) * pageSize, limit: pageSize };
    if (search) params.search = search;
    if (role === "admin" || role === "member") params.role = role;
    if (status === "active" || status === "disabled") params.is_active = status === "active";
    if (status === "pending") params.approval_status = "pending";
    void getUsers(params).then(data => {
      if (!active) return;
      const lastPage = Math.max(1, Math.ceil(data.total / pageSize));
      if (page > lastPage) setPage(lastPage);
      else setResult(data);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [page, role, status, search, query, version]);

  const close = () => { if (!busy) setAction(null); };
  const save: DialogProps["save"] = async (request, message, onConflict) => {
    if (busy || !action) return;
    setBusy(true);
    try {
      await request();
      toast.success(t(message));
      setAction(null);
      if (action.kind === "create") setPage(1);
      if (action.target?.id === user?.id && action.kind === "password") {
        logout();
        return;
      }
      if (action.target?.id === user?.id && action.kind === "edit") {
        void refreshUser().catch(() => toast.error(t("auth:couldNotLoadAccount")));
      }
      reload();
    } catch (error) {
      const response = (error as AxiosError<{ detail?: string }>).response;
      if (response?.status === 409 && onConflict) return onConflict();
      const detail = response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : t("auth:userActionFailed"));
    } finally {
      setBusy(false);
    }
  };

  const totalPages = Math.ceil((result?.total ?? 0) / pageSize);
  const dialogProps = { busy, close, save };
  return <>
    <UserSummary version={version} />
    <section className="cyber-card p-0">
      <div className="cyber-card-header flex-wrap">
        <Input type="search" className="cyber-input min-w-48 flex-1" placeholder={t("auth:searchUsers")}
          aria-label={t("auth:searchUsers")} value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} />
        <div className="w-44 max-sm:flex-1">
          <RoleSelect filter value={role} onChange={value => { setRole(value); setPage(1); }} />
        </div>
        <Select value={status} onValueChange={value => { setStatus(value); setPage(1); }}>
          <SelectTrigger aria-label={t("common:uiStatus")} className="cyber-input w-40 max-sm:flex-1"><SelectValue /></SelectTrigger>
          <SelectContent className="cyber-dialog">
            <SelectItem value="all">{t("auth:allStatuses")}</SelectItem>
            <SelectItem value="active">{t("auth:active")}</SelectItem>
            <SelectItem value="disabled">{t("auth:disabled")}</SelectItem>
            <SelectItem value="pending">{t("auth:pendingApproval")}</SelectItem>
          </SelectContent>
        </Select>
        <Button className="cyber-btn-primary" onClick={() => setAction({ kind: "create" })}>
          <Plus />{t("auth:createUser")}
        </Button>
      </div>
      {failed ? <div role="alert" className="flex items-center justify-center gap-3 p-6">
        {t("auth:usersLoadFailed")}<Button variant="outline" onClick={reload}>{t("common:retry")}</Button>
      </div> : !result?.users.length ? <p role="status" className="p-8 text-center text-muted-foreground">
        {result ? t("auth:noUsers") : t("common:loading")}
      </p> : <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wider text-muted-foreground">
            <tr>{["auth:user", "auth:userRole", "common:uiStatus", "common:created", "auth:actions"].map(key =>
              <th scope="col" className="whitespace-nowrap px-4 py-3 last:text-right" key={key}>{t(key)}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-border border-t border-border">
            {result.users.map(target => {
              const self = target.id === user?.id;
              const primaryName = target.username || target.full_name || target.email || target.id;
              const fullName = target.full_name && target.full_name !== primaryName ? target.full_name : "";
              const pending = target.approval_status === "pending";
              return <tr key={target.id} className="hover:bg-muted/40 motion-safe:transition-colors">
                <td className="px-4 py-3"><div className="flex items-center gap-3">
                  <Avatar className="size-9">
                    <AvatarImage src={target.avatar_url} alt="" />
                    <AvatarFallback className="bg-primary/10 text-primary">{primaryName?.charAt(0).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-40 max-w-80 break-words">
                    <div className="font-semibold">{primaryName}</div>
                    {(fullName || target.email) && (
                      <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                        {fullName && <span>{fullName}</span>}
                        {fullName && target.email && <span aria-hidden="true">·</span>}
                        {target.email && <span>{target.email}</span>}
                      </div>
                    )}
                  </div>
                </div></td>
                <td className="px-4"><Badge className={target.role === "admin" ? "cyber-badge-primary" : "cyber-badge-muted"}>{t(roles[target.role])}</Badge></td>
                <td className="px-4"><div className="flex flex-wrap gap-1">
                  {pending && <Badge className="cyber-badge-warning">{t("auth:pendingApproval")}</Badge>}
                  <Badge className={target.is_active ? "cyber-badge-success" : "cyber-badge-danger"}>
                    {t(target.is_active ? "auth:active" : "auth:disabled")}
                  </Badge>
                </div></td>
                <td className="whitespace-nowrap px-4 text-muted-foreground">{new Date(target.created_at).toLocaleDateString(uiLocale())}</td>
                <td className="px-4"><div className="flex justify-end gap-1">
                  {pending && <Button variant="ghost" size="icon" title={t("auth:approveUser")} aria-label={t("auth:approveUser")}
                    className="cyber-btn-ghost size-9 text-amber-700 [&_svg]:size-4 dark:text-amber-400"
                    onClick={() => setAction({ kind: "approve", target })}>
                    <UserCheck />
                  </Button>}
                  {([
                    ["edit", Pencil, "auth:editUser"],
                    ["password", KeyRound, "auth:resetPassword"],
                    ["toggle", Power, target.is_active ? "auth:disableUser" : "auth:enableUser"],
                    ["delete", Trash2, "auth:deleteUser"],
                  ] as const).map(([kind, Icon, label]) => (
                    <Button key={kind} variant="ghost" size="icon" title={t(label)} aria-label={t(label)}
                      className={`cyber-btn-ghost size-9 [&_svg]:size-4 ${kind === "delete" ? "text-destructive" : ""}`}
                      disabled={self && (kind === "toggle" || kind === "delete")} onClick={() => setAction({ kind, target })}>
                      <Icon />
                    </Button>
                  ))}
                </div></td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>}
      {totalPages > 1 && <nav aria-label={t("common:uiPagination")} className="flex items-center justify-end gap-3 border-t border-border p-3 text-sm">
        <Button variant="outline" size="icon" aria-label={t("common:uiPrevious")} disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft /></Button>
        {t("projects:pageIndicator", { page, totalPages })}
        <Button variant="outline" size="icon" aria-label={t("common:uiNext")} disabled={page === totalPages} onClick={() => setPage(page + 1)}><ChevronRight /></Button>
      </nav>}
    </section>
    {action && (action.kind === "toggle" ?
      <AlertDialog open onOpenChange={close}>
        <AlertDialogContent className="cyber-dialog motion-reduce:animate-none">
          <AlertDialogHeader>
            <AlertDialogTitle>{t(action.target.is_active ? "auth:disableUser" : "auth:enableUser")}</AlertDialogTitle>
            <AlertDialogDescription className="break-words">
              {t(action.target.is_active ? "auth:confirmDisable" : "auth:confirmEnable", { email: action.target.email || action.target.username || "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cyber-btn-outline" disabled={busy}>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction className="cyber-btn-primary" disabled={busy} onClick={e => {
              e.preventDefault();
              void save(() => toggleUserStatus(action.target.id), "common:statusUpdated");
            }}>{t(action.target.is_active ? "auth:disableUser" : "auth:enableUser")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog> : action.kind === "delete" ?
      <DeleteUserDialog {...dialogProps} target={action.target} disable={() => setAction({ kind: "toggle", target: action.target })} /> :
      action.kind === "approve" ?
      <AlertDialog open onOpenChange={close}>
        <AlertDialogContent className="cyber-dialog motion-reduce:animate-none">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("auth:approveUser")}</AlertDialogTitle>
            <AlertDialogDescription className="break-words">
              {t("auth:confirmApprove", { email: action.target.email || action.target.username || "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cyber-btn-outline" disabled={busy}>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction className="cyber-btn-primary" disabled={busy} onClick={event => {
              event.preventDefault();
              void save(() => approveUser(action.target.id), "auth:userApproved");
            }}>{t("auth:approveUser")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog> :
      <UserEditor {...dialogProps} action={action} self={action.target?.id === user?.id} />
    )}
  </>;
}

interface DialogProps {
  busy: boolean;
  close: () => void;
  save: (request: () => Promise<unknown>, message: string, onConflict?: () => void) => Promise<void>;
}

function UserEditor({ action, self, busy, close, save }: DialogProps & { action: Editor; self: boolean }) {
  const { t } = useTranslation();
  const { kind, target } = action;
  const [role, setRole] = useState(target?.role ?? "member");
  const [active, setActive] = useState(true);
  const [error, setError] = useState("");
  const title = { create: "auth:createUser", edit: "auth:editUser", password: "auth:resetPassword" }[kind];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (kind === "password") {
      const password = String(form.get("password") ?? "");
      if (Array.from(password.trim()).length < 6 || new TextEncoder().encode(password).length > 72) {
        setError(t("auth:passwordLimits"));
        return;
      }
      if (password !== form.get("confirm")) {
        setError(t("auth:passwordsDoNotMatch"));
        return;
      }
      void save(() => updateUser(target.id, { password }), "auth:passwordUpdated");
      return;
    }
    const username = kind === "create" ? String(form.get("username") ?? "").trim() : "";
    if (kind === "create" && !username) {
      setError(t("auth:enterUsername"));
      return;
    }
    const full_name = String(form.get("name")).trim();
    if (!full_name) {
      setError(t("auth:enterName"));
      return;
    }
    const email = String(form.get("email") ?? "").trim();
    if (kind === "create") {
      void save(() => createUser({
        username, full_name, email: email || undefined, role, is_active: active,
      }), "auth:userCreated");
    } else {
      const changeRole = !self && role !== target.role;
      void save(() => updateUser(target.id, {
        full_name, email: email || null, ...(changeRole && { role }),
      }), "auth:accountUpdated");
    }
  }

  return <Dialog open onOpenChange={close}>
    <DialogContent className="cyber-dialog max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto motion-reduce:animate-none"
      {...(kind !== "password" && { "aria-describedby": undefined })}>
      <form onSubmit={submit} onChange={() => setError("")} className="space-y-5">
        <DialogHeader>
          <DialogTitle>{t(title)}</DialogTitle>
          {kind === "password" && <DialogDescription className="break-words">{t("auth:resetWarning", { email: target.email || target.username || "" })}</DialogDescription>}
        </DialogHeader>
        <div className="grid gap-4 px-6">
          {kind !== "password" && <>
            <Label className="grid gap-2">{t("auth:name")}<Input className="cyber-input" name="name" required defaultValue={target?.full_name} /></Label>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid content-start gap-2">
                <Label htmlFor="user-form-username">{t("auth:username")}</Label>
                <Input
                  id="user-form-username"
                  className="cyber-input"
                  name="username"
                  required={kind === "create"}
                  disabled={kind === "edit"}
                  placeholder={kind === "create" ? t("auth:usernamePlaceholder") : undefined}
                  title={kind === "edit" ? t("auth:usernameCannotBeChanged") : undefined}
                  defaultValue={target?.username ?? ""}
                  autoComplete="off"
                />
                {kind === "edit" && <span className="text-xs text-muted-foreground">{t("auth:usernameCannotBeChanged")}</span>}
              </div>
              <Label className="grid gap-2">{t("auth:emailOptional")}<Input className="cyber-input" name="email" type="email" defaultValue={target?.email ?? ""} /></Label>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2"><Label>{t("auth:userRole")}</Label>
                <RoleSelect value={role} onChange={value => setRole(value as UserRecord["role"])} disabled={self} />
              </div>
            </div>
            {self && <p className="text-sm text-muted-foreground">{t("auth:ownRole")}</p>}
            {target?.role === "admin" && role === "member" && <p className="text-sm text-amber-700 dark:text-amber-400">{t("auth:demotionWarning")}</p>}
          </>}
          {kind === "password" && <div className="space-y-2 rounded-lg border border-border bg-muted/50 p-3">
            <p className="text-xs text-muted-foreground">{t("auth:defaultPasswordResetHint")}</p>
            <Button
              type="button"
              variant="outline"
              className="cyber-btn-outline w-full"
              disabled={busy}
              onClick={() => void save(
                () => updateUser(target.id, { password: DEFAULT_INITIAL_PASSWORD }),
                "auth:passwordResetToDefault",
              )}
            >
              <KeyRound className="mr-2 size-4" />
              {t("auth:resetToDefaultPassword")}
            </Button>
          </div>}
          {kind === "password" && <Label className="grid gap-2">{t("auth:newPassword")}
            <Input className="cyber-input" type="password" name="password" required autoComplete="new-password" placeholder={t("auth:passwordLimits")} />
          </Label>}
          {kind === "password" && <Label className="grid gap-2">{t("auth:confirmPassword")}
            <Input className="cyber-input" type="password" name="confirm" required autoComplete="new-password" />
          </Label>}
          {kind === "create" && <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
            <KeyRound className="mt-0.5 size-4 shrink-0 text-primary" />
            <span>{t("auth:defaultInitialPasswordHint", { password: DEFAULT_INITIAL_PASSWORD })}</span>
          </div>}
          {kind === "create" && <div className="flex items-center justify-between">
            <Label htmlFor="user-active">{t("auth:active")}</Label>
            <div className="flex items-center gap-2">
              <span className={`font-mono text-xs font-bold uppercase tracking-wide ${
                active ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"
              }`}>
                {t(active ? "auth:active" : "auth:disabled")}
              </span>
              <Switch id="user-active" checked={active} onCheckedChange={setActive} />
            </div>
          </div>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="cyber-btn-outline" disabled={busy} onClick={close}>{t("common:cancel")}</Button>
          <Button type="submit" className="cyber-btn-primary" disabled={busy}>{t(kind === "edit" ? "common:saveChanges" : title)}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function DeleteUserDialog({ target, disable, busy, close, save }: DialogProps & { target: UserRecord; disable: () => void }) {
  const { t } = useTranslation();
  const [conflict, setConflict] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [options, setOptions] = useState<UserRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function loadRecipients() {
    setConflict(true);
    setLoading(true);
    setFailed(false);
    setRecipient("");
    try {
      const active: UserRecord[] = [];
      while (true) {
        const { users, total } = await getUsers({ is_active: true, skip: active.length, limit: 100 });
        active.push(...users);
        if (active.length >= total || !users.length) break;
      }
      setOptions(active.filter(user =>
        user.id !== target.id && user.is_active && user.approval_status !== "pending"));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return <Dialog open onOpenChange={close}>
    <DialogContent className="cyber-dialog w-[calc(100%-2rem)] max-h-[90dvh] overflow-y-auto motion-reduce:animate-none">
      <DialogHeader>
        <DialogTitle>{t("auth:deleteUser")}</DialogTitle>
        <DialogDescription className="break-words">{t("auth:confirmDeleteUser", { email: target.email || target.username || "" })}</DialogDescription>
      </DialogHeader>
      {conflict && <div className="grid min-w-0 gap-3 px-6">
        <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">{t("auth:ownershipConflict")}</p>
        {target.is_active && <Button className="cyber-btn-outline" variant="outline" disabled={busy} onClick={disable}>
          {t("auth:disableInstead")}
        </Button>}
        {failed ? <Button variant="outline" onClick={loadRecipients}>{t("common:retry")}</Button> :
          <Select value={recipient} onValueChange={setRecipient} disabled={busy || loading || !options.length}>
            <SelectTrigger className="cyber-input min-w-0" aria-label={t("auth:reassignTo")}>
              <SelectValue placeholder={t(loading ? "common:loading" : options.length ? "auth:reassignTo" : "auth:noUsers")} />
            </SelectTrigger>
            <SelectContent className="cyber-dialog max-w-[90vw]">
              {options.map(user => <SelectItem key={user.id} value={user.id}>{user.full_name} ({user.email || user.username})</SelectItem>)}
            </SelectContent>
          </Select>}
      </div>}
      <DialogFooter>
        <Button variant="outline" className="cyber-btn-outline" disabled={busy} onClick={close}>{t("common:cancel")}</Button>
        <Button variant="destructive" disabled={busy || (conflict && !recipient)}
          onClick={() => save(() => deleteUser(target.id, recipient || undefined), "common:deleted", loadRecipients)}>
          {t(conflict ? "auth:transferAndDelete" : "common:confirmDeletion")}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
