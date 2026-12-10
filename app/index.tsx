import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { normalizePhoneForAuth } from "@/modules/auth/phone";

type AuthMode = "login" | "register" | "recovery";
type AuthMethod = "email" | "phone";

export default function HomeScreen() {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<AuthMode>("login");
  const [authMethod, setAuthMethod] = useState<AuthMethod>("email");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [verifiedPhone, setVerifiedPhone] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [organizations, setOrganizations] = useState<{ id: string; name: string }[]>([]);
  const [organizationName, setOrganizationName] = useState("");
  const [organizationLoading, setOrganizationLoading] = useState(false);
  const [linkPhone, setLinkPhone] = useState("");
  const [linkPhoneOtp, setLinkPhoneOtp] = useState("");
  const [linkPhonePending, setLinkPhonePending] = useState(false);
  const [linkPhoneBusy, setLinkPhoneBusy] = useState(false);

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
    const organization = organizationName.trim();
    if (organization.length < 2) { setMessage("Indique um nome com pelo menos 2 caracteres."); return; }
    setOrganizationLoading(true);
    setMessage("");
    try {
      const { data, error } = await supabase.from("organizations")
        .insert({ name: organization, owner_user_id: session.user.id })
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

  const requestPhoneLink = async () => {
    if (!supabase || !session) return;
    const normalized = normalizePhoneForAuth(linkPhone);
    if (!normalized) { setMessage("Indique um número válido com indicativo internacional."); return; }
    setLinkPhoneBusy(true);
    setMessage("");
    try {
      const { error } = await supabase.auth.updateUser({ phone: normalized });
      if (error) throw error;
      setLinkPhone(normalized);
      setLinkPhonePending(true);
      setLinkPhoneOtp("");
      setMessage(`Enviámos um código SMS para ${normalized}. Confirme-o para associar o número a esta conta.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Não foi possível iniciar a associação do número.");
    } finally {
      setLinkPhoneBusy(false);
    }
  };

  const verifyPhoneLink = async () => {
    if (!supabase || !session || !linkPhone) return;
    if (!/^\\d{6}$/.test(linkPhoneOtp.trim())) {
      setMessage("Introduza o código SMS de 6 dígitos.");
      return;
    }
    setLinkPhoneBusy(true);
    setMessage("");
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        phone: linkPhone,
        token: linkPhoneOtp.trim(),
        type: "phone_change",
      });
      if (error) throw error;
      if (data.session) setSession(data.session);
      setLinkPhonePending(false);
      setLinkPhone("");
      setLinkPhoneOtp("");
      setMessage("Número associado à sua conta. Poderá utilizá-lo para iniciar sessão.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Não foi possível confirmar o número.");
    } finally {
      setLinkPhoneBusy(false);
    }
  };

  const submit = async () => {
    if (!supabase) return;
    setMessage("");
    setBusy(true);
    try {
      if (mode === "recovery") {
        if (!email.trim()) throw new Error("Introduza o seu e-mail.");
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
        if (error) throw error;
        setMessage("Se o endereço estiver registado, receberá instruções para recuperar o acesso.");
        return;
      }

      if (authMethod === "phone") {
        if (mode === "register" && !name.trim()) throw new Error("Indique o seu nome.");
        if (otpSent) {
          if (!/^\d{6}$/.test(otp.trim())) throw new Error("Introduza o código SMS de 6 dígitos.");
          const { error } = await supabase.auth.verifyOtp({
            phone: verifiedPhone,
            token: otp.trim(),
            type: "sms",
          });
          if (error) throw error;
          setMessage("Número confirmado. A sessão foi iniciada.");
        } else {
          const normalized = normalizePhoneForAuth(phone);
          if (!normalized) throw new Error("Indique um número válido com indicativo internacional. Para Moçambique, pode usar 84 123 4567 ou +258 84 123 4567.");
          const { error } = await supabase.auth.signInWithOtp({
            phone: normalized,
            options: {
              shouldCreateUser: mode === "register",
              ...(mode === "register" ? { data: { full_name: name.trim() } } : {}),
            },
          });
          if (error) throw error;
          setVerifiedPhone(normalized);
          setOtpSent(true);
          setOtp("");
          setMessage(`Enviámos um código de confirmação por SMS para ${normalized}. Introduza-o para continuar.`);
        }
        return;
      }

      if (!email.trim()) throw new Error("Introduza o seu e-mail.");
      if (password.length < 8) throw new Error("A palavra-passe deve ter pelo menos 8 caracteres.");
      if (mode === "register" && !name.trim()) throw new Error("Indique o seu nome.");
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { full_name: name.trim() } } });
        if (error) throw error;
        setMessage("Registo recebido. Confirme o e-mail, caso a confirmação esteja activa.");
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Não foi possível concluir a operação.");
    } finally {
      setBusy(false);
    }
  };

  const resendOtp = async () => {
    if (!supabase || !verifiedPhone) return;
    setBusy(true);
    setMessage("");
    try {
      const { error } = await supabase.auth.signInWithOtp({
        phone: verifiedPhone,
        options: { shouldCreateUser: mode === "register", ...(mode === "register" ? { data: { full_name: name.trim() } } : {}) },
      });
      if (error) throw error;
      setOtp("");
      setMessage(`Novo código enviado para ${verifiedPhone}.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Não foi possível reenviar o código.");
    } finally {
      setBusy(false);
    }
  };

  const resetAuthFlow = (nextMode: AuthMode) => {
    setMode(nextMode);
    setAuthMethod("email");
    setOtpSent(false);
    setOtp("");
    setVerifiedPhone("");
    setMessage("");
  };

  if (loading) return <View style={s.center}><ActivityIndicator size="large" color="#176B55" /><Text style={s.body}>A preparar a sua sessão...</Text></View>;
  if (!supabase) return <View style={s.container}><Text style={s.brand}>MEURUCA</Text><Text style={s.title}>Gestão de Negócios sobre Rodas</Text><Text style={s.body}>A ligação ao Supabase ainda não está configurada neste ambiente.</Text><View style={s.notice}><Text style={s.noticeTitle}>Configuração necessária</Text><Text style={s.body}>Definir EXPO_PUBLIC_SUPABASE_URL e EXPO_PUBLIC_SUPABASE_ANON_KEY nas variáveis de ambiente.</Text></View></View>;
  if (session) return <View style={s.container}>
    <Text style={s.brand}>MEURUCA</Text>
    <Text style={s.title}>Bem-vindo à sua gestão sobre rodas.</Text>
    <Text style={s.body}>Sessão iniciada: {session.user.email ?? session.user.phone ?? "utilizador autenticado"}</Text>
    <View style={s.notice}>
      <Text style={s.noticeTitle}>Acesso e segurança</Text>
      <Text style={s.body}>Número associado: {session.user.phone ?? "Ainda não associado"}</Text>
      {!linkPhonePending ? <>
        <TextInput accessibilityLabel="Número a associar à conta" placeholder="Número de telemóvel (ex.: 84 123 4567)" value={linkPhone} onChangeText={setLinkPhone} style={s.input} keyboardType="phone-pad" autoComplete="tel" />
        <Pressable style={s.secondary} onPress={requestPhoneLink} disabled={linkPhoneBusy}>
          {linkPhoneBusy ? <ActivityIndicator color="#176B55" /> : <Text style={s.secondaryText}>Associar ou alterar número</Text>}
        </Pressable>
      </> : <>
        <TextInput accessibilityLabel="Código SMS para associar número" placeholder="Código SMS de 6 dígitos" value={linkPhoneOtp} onChangeText={setLinkPhoneOtp} style={s.input} keyboardType="number-pad" autoComplete="one-time-code" maxLength={6} />
        <Pressable style={s.primary} onPress={verifyPhoneLink} disabled={linkPhoneBusy}>
          {linkPhoneBusy ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Confirmar e associar número</Text>}
        </Pressable>
        <Pressable style={s.link} onPress={() => { setLinkPhonePending(false); setLinkPhoneOtp(""); setMessage(""); }}><Text style={s.linkText}>Cancelar associação</Text></Pressable>
      </>}
    </View>
    <Text style={s.noticeTitle}>As suas organizações</Text>
    {organizations.map((organization) => <Pressable key={organization.id} style={s.organization} onPress={() => router.push({ pathname: "/fleet", params: { organizationId: organization.id } })} accessibilityRole="button" accessibilityLabel={`Abrir frota de ${organization.name}`}><Text style={s.organizationName}>{organization.name}</Text><Text style={s.body}>Abrir gestão da frota</Text></Pressable>)}
    {organizations.length === 0 ? <Text style={s.body}>Ainda não existe uma organização associada à sua conta. Crie a primeira para começar.</Text> : null}
    <TextInput accessibilityLabel="Nome da organização" placeholder="Nome da organização ou frota" value={organizationName} onChangeText={setOrganizationName} style={s.input} />
    <Pressable style={s.primary} onPress={createOrganization} disabled={organizationLoading}>
      {organizationLoading ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Criar organização</Text>}
    </Pressable>
    {message ? <Text accessibilityRole="alert" style={s.message}>{message}</Text> : null}
    <Pressable style={s.secondary} onPress={() => { void supabase?.auth.signOut(); }}><Text style={s.secondaryText}>Terminar sessão</Text></Pressable>
  </View>;

  return <View style={s.container}>
    <Text style={s.brand}>MEURUCA</Text>
    <Text style={s.title}>{mode === "login" ? "Entre na sua conta" : mode === "register" ? "Criar conta" : "Recuperar acesso"}</Text>
    <Text style={s.body}>Acompanhe os seus veículos, receitas e despesas num só lugar.</Text>
    {mode !== "recovery" ? <View style={s.methodSwitch}>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: authMethod === "email" }} style={[s.methodOption, authMethod === "email" && s.methodSelected]} onPress={() => { setAuthMethod("email"); setOtpSent(false); setOtp(""); setMessage(""); }}><Text style={[s.methodText, authMethod === "email" && s.methodTextSelected]}>E-mail</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: authMethod === "phone" }} style={[s.methodOption, authMethod === "phone" && s.methodSelected]} onPress={() => { setAuthMethod("phone"); setOtpSent(false); setOtp(""); setMessage(""); }}><Text style={[s.methodText, authMethod === "phone" && s.methodTextSelected]}>Número de telemóvel</Text></Pressable>
    </View> : null}
    {mode === "register" && !otpSent ? <TextInput accessibilityLabel="Nome completo" placeholder="Nome completo" value={name} onChangeText={setName} style={s.input} autoCapitalize="words" /> : null}
    {mode === "recovery" || authMethod === "email" ? <TextInput accessibilityLabel="E-mail" placeholder="E-mail" value={email} onChangeText={setEmail} style={s.input} keyboardType="email-address" autoCapitalize="none" autoComplete="email" /> : null}
    {mode !== "recovery" && authMethod === "phone" && !otpSent ? <TextInput accessibilityLabel="Número de telemóvel" placeholder="Número de telemóvel (ex.: 84 123 4567)" value={phone} onChangeText={setPhone} style={s.input} keyboardType="phone-pad" autoComplete="tel" /> : null}
    {mode !== "recovery" && authMethod === "phone" && otpSent ? <><Text style={s.body}>Código enviado para {verifiedPhone}</Text><TextInput accessibilityLabel="Código SMS" placeholder="Código SMS de 6 dígitos" value={otp} onChangeText={setOtp} style={s.input} keyboardType="number-pad" autoComplete="one-time-code" maxLength={6} /></> : null}
    {mode !== "recovery" && authMethod === "email" ? <TextInput accessibilityLabel="Palavra-passe" placeholder="Palavra-passe (mínimo 8 caracteres)" value={password} onChangeText={setPassword} style={s.input} secureTextEntry autoComplete={mode === "login" ? "current-password" : "new-password"} /> : null}
    {message ? <Text accessibilityRole="alert" style={s.message}>{message}</Text> : null}
    <Pressable style={s.primary} onPress={submit} disabled={busy}>{busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>{otpSent ? "Confirmar código" : mode === "login" ? "Entrar" : mode === "register" ? "Criar conta" : "Enviar instruções"}</Text>}</Pressable>
    {otpSent ? <><Pressable style={s.link} onPress={resendOtp} disabled={busy}><Text style={s.linkText}>Reenviar código SMS</Text></Pressable><Pressable style={s.link} onPress={() => { setOtpSent(false); setOtp(""); setMessage(""); }}><Text style={s.linkText}>Alterar número de telemóvel</Text></Pressable></> : null}
    {mode === "login" && !otpSent ? <><Pressable style={s.link} onPress={() => resetAuthFlow("recovery")}><Text style={s.linkText}>Esqueci-me da palavra-passe</Text></Pressable><Pressable style={s.secondary} onPress={() => resetAuthFlow("register")}><Text style={s.secondaryText}>Ainda não tenho conta</Text></Pressable></> : null}
    {mode !== "login" && !otpSent ? <Pressable style={s.link} onPress={() => resetAuthFlow("login")}><Text style={s.linkText}>Voltar ao início de sessão</Text></Pressable> : null}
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
  link: { alignItems: "center", padding: 14 },
  linkText: { color: "#176B55", fontSize: 15, fontWeight: "600" },
  message: { color: "#A33B32", fontSize: 14, lineHeight: 20, marginVertical: 8 },
  notice: { backgroundColor: "#EAF2EE", borderRadius: 14, padding: 18, marginVertical: 12 },
  noticeTitle: { color: "#176B55", fontSize: 16, fontWeight: "700", marginBottom: 8 },
  organization: { borderWidth: 1, borderColor: "#D7E0DB", borderRadius: 12, padding: 14, backgroundColor: "#FFF", marginBottom: 10 },
  organizationName: { fontSize: 17, color: "#17211D", fontWeight: "700", marginBottom: 4 },
  methodSwitch: { flexDirection: "row", borderWidth: 1, borderColor: "#CBD5D0", borderRadius: 12, padding: 4, marginBottom: 16, backgroundColor: "#FFF" },
  methodOption: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 9, paddingHorizontal: 8 },
  methodSelected: { backgroundColor: "#EAF2EE" },
  methodText: { color: "#59645F", fontSize: 14, fontWeight: "600" },
  methodTextSelected: { color: "#176B55" },
  footer: { textAlign: "center", color: "#77817C", fontSize: 13, marginTop: 22 },
});
