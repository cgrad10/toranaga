import React from "react";
import { ActivityIndicator, Platform, Text, View } from "react-native";
import { useFonts } from "expo-font";
import { Merriweather_700Bold } from "@expo-google-fonts/merriweather";
import { SourceSans3_400Regular, SourceSans3_600SemiBold } from "@expo-google-fonts/source-sans-3";
import { Dashboard } from "@beancount/ui";

function resolveApiBaseUrl(): string {
  const envValue = (
    globalThis as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.EXPO_PUBLIC_API_BASE_URL;

  if (typeof envValue === "string" && envValue.trim().length > 0) {
    return envValue.trim();
  }
  return Platform.OS === "android" ? "http://10.0.2.2:8000" : "http://localhost:8000";
}

export default function App() {
  const [fontsLoaded] = useFonts({
    Merriweather_700Bold,
    SourceSans3_400Regular,
    SourceSans3_600SemiBold,
  });

  if (!fontsLoaded) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#141b18", gap: 10 }}>
        <ActivityIndicator color="#6db8a2" />
        <Text style={{ color: "#baccc2" }}>Loading Beancount Companion...</Text>
      </View>
    );
  }

  return (
    <Dashboard
      apiBaseUrl={resolveApiBaseUrl()}
      refreshMs={5000}
      defaultTab="overview"
      defaultTimeRange="6M"
      density="comfortable"
    />
  );
}
