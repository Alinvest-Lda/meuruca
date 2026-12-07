import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import { createClient, Session } from "@supabase/supabase-js";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";
const storage = {
  getItem: (k: string) => Platform.OS === "web" ? Promise.resolve(globalThis.localStorage?.getItem(k) ?? null) : SecureStore.getItemAsync(k),
  setItem: (k: string, v: string) => Platform.OS === "web" ? Promise.resolve(globalThis.localStorage?.setItem(k, v)) : SecureStore.setItemAsync(k, v),
  removeItem: (k: string) => Platform.OS === "web" ? Promise.resolve(globalThis.localStorage?.removeItem(k)) : SecureStore.deleteItemAsync(k),
};
const supabase = url && key ? createClient(url, key, { auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: Platform.OS === "web" } }) : null;

export default function HomeScreen() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"login" | "register" | "recovery">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [organizations, setOrganizations] = useState<{ id: string; name: string }[]>([]);
  const [organizationName, setOrganizationName] = useState("");
  const [organizationLoading, setOrganizationLoading] = useState(false);

  useEffect(() => {
    if (!supabase) { setLoading(false); return; }
    let active = true;
    supabase.auth.getSession().then(({ data }) => { if (active) { setSession(data.session); setLoading(false); } });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => { active = false; data.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!supabase || !session?.user.id) { setOrganizations([]); return; }
    let active = true;
    supabase.from("organizations").select("id,name").order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setMessage("Não foi possível carregar as organizações. Tente novamente.");
        else setOrganizations(data ?? []);
      });
    return () => { active = false; };
  }, [session?.user.id]);

  const createOrganization = async () => {
    if (!supabase || !session?.user.id) return;
    const name = organizationName.trim();
    if (name.length < 2) { setMessage("Indique um nome com pelo menos 2 caracteres."); return; }
    setOrganizationLoading(true);
    setMessage("");
    try {
      const { data, error } = await supabase.from("organizations")
        .insert({ name, owner_user_id: session.user.id })
        .select("id,name").single();
      if (error) throw error;
      setOrganizations((current) => [...current, data]);
      setOrganizationName("");
      setMessage("Organização criada. A sua conta ficou associada como proprietário.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Não foi possível criar a organização.");
    } finally {
      setOrganizationLoading(false);
    }
  };

  const submit = async () => {
    if (!supabase) return;
    setMessage("");
    if (!email.trim()) { setMessage("Introduza o seu e-mail."); return; }
    if (mode !== "recovery" && password.length < 8) { setMessage("A palavra-passe deve ter pelo menos 8 caracteres."); return; }
    if (mode === "register" && !name.trim()) { setMessage("Indique o seu nome."); return; }
    setBusy(true);
    try {
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      } else if (mode === "register") {
        const { error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { full_name: name.trim() } } });
        if (error) throw error;
        setMessage("Registo recebido. Confirme o e-mail, caso a confirmação esteja activa.");
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
        if (error) throw error;
        setMessage("Se o endereço estiver registado, receberá instruções para recuperar o acesso.");
      }
    } catch (e) { setMessage(e instanceof Error ? e.message : "Não foi possível concluir a operação."); }
    finally { setBusy(false); }
  };

  if (loading) return <View style={s.center}><ActivityIndicator size="large" color="#176B55" /><Text style={s.body}>A preparar a sua sessão...</Text></View>;
  if (!supabase) return <View style={s.container}><Text style={s.brand}>MEURUCA</Text><Text style={s.title}>Gestão de Negócios sobre Rodas</Text><Text style={s.body}>A ligação ao Supabase ainda não está configurada neste ambiente.</Text><View style={s.notice}><Text style={s.noticeTitle}>Configuração necessária</Text><Text style={s.body}>Definir EXPO_PUBLIC_SUPABASE_URL e EXPO_PUBLIC_SUPABASE_ANON_KEY nas variáveis de ambiente.</Text></View></View>;
  if (session) return <View style={s.container}>
    <Text style={s.brand}>MEURUCA</Text>
    <Text style={s.title}>Bem-vindo à sua gestão sobre rodas.</Text>
    <Text style={s.body}>Sessão iniciada: {session.user.email}</Text>
    <Text style={s.noticeTitle}>As suas organizações</Text>
    {organizations.map((organization) => <View key={organization.id} style={s.organization}><Text style={s.organizationName}>{organization.name}</Text><Text style={s.body}>Perfil: proprietário ou membro autorizado</Text></View>)}
    {organizations.length === 0 ? <Text style={s.body}>Ainda não existe uma organização associada à sua conta. Crie a primeira para começar.</Text> : null}
    <TextInput accessibilityLabel="Nome da organização" placeholder="Nome da organização ou frota" value={organizationName} onChangeText={setOrganizationName} style={s.input} />
    <Pressable style={s.primary} onPress={createOrganization} disabled={organizationLoading}>
      {organizationLoading ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Criar organização</Text>}
    </Pressable>
    {message ? <Text accessibilityRole="alert" style={s.message}>{message}</Text> : null}
    <Pressable style={s.secondary} onPress={() => supabase.auth.signOut()}><Text style={s.secondaryText}>Terminar sessão</Text></Pressable>
  </View>;

  return <View style={s.container}>
    <Text style={s.brand}>MEURUCA</Text>
    <Text style={s.title}>{mode === "login" ? "Entre na sua conta" : mode === "register" ? "Criar conta" : "Recuperar acesso"}</Text>
    <Text style={s.body}>Acompanhe os seus veículos, receitas e despesas num só lugar.</Text>
    {mode === "register" ? <TextInput accessibilityLabel="Nome completo" placeholder="Nome completo" value={name} onChangeText={setName} style={s.input} autoCapitalize="words" /> : null}
    <TextInput accessibilityLabel="E-mail" placeholder="E-mail" value={email} onChangeText={setEmail} style={s.input} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
    {mode !== "recovery" ? <TextInput accessibilityLabel="Palavra-passe" placeholder="Palavra-passe (mínimo 8 caracteres)" value={password} onChangeText={setPassword} style={s.input} secureTextEntry autoComplete={mode === "login" ? "current-password" : "new-password"} /> : null}
    {message ? <Text accessibilityRole="alert" style={s.message}>{message}</Text> : null}
    <Pressable style={s.primary} onPress={submit} disabled={busy}>{busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>{mode === "login" ? "Entrar" : mode === "register" ? "Criar conta" : "Enviar instruções"}</Text>}</Pressable>
    {mode === "login" ? <><Pressable style={s.link} onPress={() => { setMode("recovery"); setMessage(""); }}><Text style={s.linkText}>Esqueci-me da palavra-passe</Text></Pressable><Pressable style={s.secondary} onPress={() => { setMode("register"); setMessage(""); }}><Text style={s.secondaryText}>Ainda não tenho conta</Text></Pressable></> : <Pressable style={s.link} onPress={() => { setMode("login"); setMessage(""); }}><Text style={s.linkText}>Voltar ao início de sessão</Text></Pressable>}
    <Text style={s.footer}>A sua informação permanece associada à sua organização.</Text>
  </View>;
}

const s = StyleSheet.create({
  center: { flex: 1, justifyContent: "center", alignItems: "center", padding: 28, backgroundColor: "#F7F8FA" },
  container: { flex: 1, justifyContent: "center", padding: 28, backgroundColor: "#F7F8FA", width: "100%", maxWidth: 560, alignSelf: "center" },
  brand: { fontSize: 14, fontWeight: "800", letterSpacing: 2, color: "#176B55", marginBottom: 16 },
  title: { fontSize: 28, lineHeight: 36, fontWeight: "700", color: "#17211D", marginBottom: 10 },
  body: { fontSize: 16, lineHeight: 24, color: "#59645F", marginBottom: 18 },
  input: { minHeight: 56, borderWidth: 1, borderColor: "#CBD5D0", borderRadius: 12, backgroundColor: "#FFF", paddingHorizontal: 16, fontSize: 17, marginBottom: 12, color: "#17211D" },
  primary: { minHeight: 58, borderRadius: 12, backgroundColor: "#176B55", alignItems: "center", justifyContent: "center", marginTop: 6 },
  primaryText: { color: "#FFF", fontSize: 17, fontWeight: "700" },
  secondary: { minHeight: 54, borderRadius: 12, borderWidth: 1, borderColor: "#176B55", alignItems: "center", justifyContent: "center", marginTop: 12 },
  secondaryText: { color: "#176B55", fontSize: 16, fontWeight: "700" },
  link: { alignItems: "center", padding: 16 },
  linkText: { color: "#176B55", fontSize: 15, fontWeight: "600" },
  message: { color: "#A33B32", fontSize: 14, lineHeight: 20, marginVertical: 8 },
  notice: { backgroundColor: "#EAF2EE", borderRadius: 14, padding: 18, marginVertical: 12 },
  noticeTitle: { color: "#176B55", fontSize: 16, fontWeight: "700", marginBottom: 8 },
  organization: { borderWidth: 1, borderColor: "#D7E0DB", borderRadius: 12, padding: 14, backgroundColor: "#FFF", marginBottom: 10 },
  organizationName: { fontSize: 17, color: "#17211D", fontWeight: "700", marginBottom: 4 },
  footer: { textAlign: "center", color: "#77817C", fontSize: 13, marginTop: 22 },
});
