import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
const applySystemAppearance = () => document.documentElement.classList.toggle("dark", colorScheme.matches);
applySystemAppearance();
colorScheme.addEventListener("change", applySystemAppearance);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode><App /></React.StrictMode>
);
