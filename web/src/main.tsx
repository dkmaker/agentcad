import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { connect } from "./host.ts";
import "./style.css";

createRoot(document.getElementById("root")!).render(<App />);
connect();
