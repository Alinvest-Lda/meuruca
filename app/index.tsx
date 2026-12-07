import { View, Text, StyleSheet } from "react-native";

export default function HomeScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.brand}>MEURUCA</Text>
      <Text style={styles.title}>Gestão de Negócios sobre Rodas</Text>
      <Text style={styles.subtitle}>
        A fundação da plataforma está a ser preparada.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", padding: 28, backgroundColor: "#F7F8FA" },
  brand: { fontSize: 14, fontWeight: "800", letterSpacing: 2, color: "#176B55", marginBottom: 16 },
  title: { fontSize: 28, lineHeight: 36, fontWeight: "700", color: "#17211D" },
  subtitle: { fontSize: 16, lineHeight: 24, color: "#59645F", marginTop: 12 }
});
