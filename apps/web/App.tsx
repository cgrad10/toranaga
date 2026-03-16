import React from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useFonts } from "expo-font";
import { Merriweather_700Bold } from "@expo-google-fonts/merriweather";
import { SourceSans3_400Regular, SourceSans3_600SemiBold } from "@expo-google-fonts/source-sans-3";
import { Dashboard } from "@beancount/ui";

function resolveApiBaseUrl(): string {
  if (typeof window !== "undefined") {
    const queryValue = new URLSearchParams(window.location.search).get("apiBaseUrl");
    if (typeof queryValue === "string" && queryValue.trim().length > 0) {
      return queryValue.trim();
    }
  }

  const envValue = (
    globalThis as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.EXPO_PUBLIC_API_BASE_URL;

  if (typeof envValue === "string" && envValue.trim().length > 0) {
    return envValue.trim();
  }
  return "http://localhost:8000";
}

export default function App() {
  const [fontsLoaded] = useFonts({
    Merriweather_700Bold,
    SourceSans3_400Regular,
    SourceSans3_600SemiBold,
  });

  if (!fontsLoaded) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#f6f1e6", gap: 10 }}>
        <ActivityIndicator color="#1d5e4f" />
        <Text style={{ color: "#43564c" }}>Loading Beancount Companion...</Text>
      </View>
    );
  }

  return (
    <Dashboard
      apiBaseUrl={resolveApiBaseUrl()}
      refreshMs={5000}
      defaultTab="overview"
      defaultTimeRange="6M"
      density="compact"
    />
  );
}
