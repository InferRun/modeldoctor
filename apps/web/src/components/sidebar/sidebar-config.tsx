import {
  Activity,
  AlertTriangle,
  AudioWaveform,
  BarChart3,
  Bot,
  Boxes,
  Bug,
  CheckCircle2,
  Database,
  FileText,
  Gauge,
  Image as ImageIcon,
  Layers,
  LineChart,
  ListOrdered,
  type LucideIcon,
  MessageSquare,
  Mic,
  Network,
  Plug,
  Rocket,
  Server,
  Settings,
  ShieldCheck,
  ShieldHalf,
  Wrench,
} from "lucide-react";

export interface SidebarItem {
  to: string;
  icon: LucideIcon;
  labelKey: string; // sidebar:items.X
  devOnly?: boolean;
}

export interface SidebarGroup {
  id: string;
  labelKey: string; // sidebar:groups.X
  items: SidebarItem[];
}

export const sidebarGroups: SidebarGroup[] = [
  {
    id: "playground",
    labelKey: "groups.playground",
    items: [
      { to: "/playground/agent", icon: MessageSquare, labelKey: "items.playgroundChat" },
      { to: "/playground/image", icon: ImageIcon, labelKey: "items.playgroundImage" },
      { to: "/playground/audio", icon: Mic, labelKey: "items.playgroundAudio" },
      {
        to: "/playground/embeddings",
        icon: Boxes,
        labelKey: "items.playgroundEmbeddings",
      },
      { to: "/playground/rerank", icon: ListOrdered, labelKey: "items.playgroundRerank" },
    ],
  },
  {
    id: "results",
    labelKey: "groups.results",
    items: [{ to: "/results", icon: BarChart3, labelKey: "items.results" }],
  },
  {
    id: "quality-gate",
    labelKey: "groups.qualityGate",
    items: [
      {
        to: "/quality-gate/evaluations",
        icon: ShieldCheck,
        labelKey: "items.qualityGateEvaluations",
      },
      { to: "/quality-gate/runs", icon: CheckCircle2, labelKey: "items.qualityGateRuns" },
    ],
  },
  {
    id: "deployment-gate",
    labelKey: "groups.deploymentGate",
    items: [
      { to: "/deployment-gate", icon: ShieldHalf, labelKey: "items.deploymentGateModels" },
      { to: "/deployment-gate/sources", icon: Server, labelKey: "items.deploymentGateSources" },
    ],
  },
  {
    id: "diagnostics",
    labelKey: "groups.diagnostics",
    items: [
      { to: "/alerts", icon: AlertTriangle, labelKey: "items.alerts" },
      { to: "/debug", icon: Bug, labelKey: "items.requestDebug" },
      { to: "/diagnostics", icon: CheckCircle2, labelKey: "items.diagnostics" },
    ],
  },
  {
    id: "dev",
    labelKey: "groups.dev",
    items: [
      {
        to: "/dev/charts",
        icon: LineChart,
        labelKey: "items.devCharts",
        devOnly: true,
      },
      {
        to: "/dev/deployments",
        icon: Rocket,
        labelKey: "items.deploymentRecipes",
      },
    ],
  },
];

/** Top-of-rail items rendered ABOVE all groups. Connections is foundational
 * (every playground tab depends on a saved connection),
 * so promoting it out of the bottom utility area keeps it one click away
 * from anywhere in the app. */
export const sidebarPrimaryItems: SidebarItem[] = [
  { to: "/connections", icon: Database, labelKey: "items.connections" },
  { to: "/mcp-servers", icon: Plug, labelKey: "items.mcpServers" },
  { to: "/skills", icon: Wrench, labelKey: "items.skills" },
];

export const sidebarUtilityItems: SidebarItem[] = [
  { to: "/settings", icon: Settings, labelKey: "items.settings" },
];
