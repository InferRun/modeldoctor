import { Navigate, type RouteObject, useParams, useSearchParams } from "react-router-dom";
import { AlertsPage } from "@/features/alerts/AlertsPage";
import { LoginPage } from "@/features/auth/LoginPage";
import { ProtectedRoute } from "@/features/auth/ProtectedRoute";
import { RegisterPage } from "@/features/auth/RegisterPage";
import { ConnectionsPage } from "@/features/connections/ConnectionsPage";
import { DeploymentGatePage } from "@/features/deployment-gate/DeploymentGatePage";
import { ModelDetailPage } from "@/features/deployment-gate/ModelDetailPage";
import { SourcesPage } from "@/features/deployment-gate/SourcesPage";
import { DeploymentRecipesPage } from "@/features/deployment-recipes";
import { DevChartsPage } from "@/features/dev-charts";
import { DiagnosticsPage } from "@/features/diagnostics/DiagnosticsPage";
import { ErrorPage } from "@/features/error/ErrorPage";
import { LlmJudgeProvidersPage } from "@/features/llm-judge-providers/LlmJudgeProvidersPage";
import { McpServersPage } from "@/features/mcp-servers/McpServersPage";
import { MeLayout } from "@/features/me/MeLayout";
import { MeNotificationsPage } from "@/features/me/MeNotificationsPage";
import { ProfilePage } from "@/features/me/ProfilePage";
import { SecurityPage } from "@/features/me/SecurityPage";
import { NotFoundPage } from "@/features/not-found/NotFoundPage";
import { AgentPage } from "@/features/playground/agent/AgentPage";
import { AudioPage } from "@/features/playground/audio/AudioPage";
import { ChatComparePage } from "@/features/playground/chat-compare/ChatComparePage";
import { EmbeddingsPage } from "@/features/playground/embeddings/EmbeddingsPage";
import { ImagePage } from "@/features/playground/image/ImagePage";
import { RerankPage } from "@/features/playground/rerank/RerankPage";
import { DatasourcesPage } from "@/features/prometheus-datasources/DatasourcesPage";
import { EvaluationCreatePage } from "@/features/quality-gate/EvaluationCreatePage";
import { EvaluationDetailPage } from "@/features/quality-gate/EvaluationDetailPage";
import { EvaluationsListPage } from "@/features/quality-gate/EvaluationsListPage";
import { RunCreatePage } from "@/features/quality-gate/RunCreatePage";
import { RunReportPage } from "@/features/quality-gate/RunReportPage";
import { RunsListPage } from "@/features/quality-gate/RunsListPage";
import { RequestDebugPage } from "@/features/request-debug/RequestDebugPage";
import { ResultsPage } from "@/features/results/ResultsPage";
import { SettingsPage } from "@/features/settings/SettingsPage";
import { SkillsPage } from "@/features/skills/SkillsPage";
import { AppShell } from "@/layouts/AppShell";

export const routes: RouteObject[] = [
  { path: "/login", element: <LoginPage />, errorElement: <ErrorPage /> },
  { path: "/register", element: <RegisterPage />, errorElement: <ErrorPage /> },
  {
    element: <ProtectedRoute />,
    errorElement: <ErrorPage />,
    children: [
      {
        path: "/",
        element: <AppShell />,
        errorElement: <ErrorPage />,
        children: [
          {
            path: "quality-gate",
            element: <Navigate to="/quality-gate/evaluations" replace />,
          },
          { path: "quality-gate/evaluations", element: <EvaluationsListPage /> },
          { path: "quality-gate/evaluations/new", element: <EvaluationCreatePage /> },
          { path: "quality-gate/evaluations/:id", element: <EvaluationDetailPage /> },
          { path: "quality-gate/runs", element: <RunsListPage /> },
          { path: "quality-gate/runs/new", element: <RunCreatePage /> },
          { path: "quality-gate/runs/:id", element: <RunReportPage /> },
          { path: "deployment-gate", element: <DeploymentGatePage /> },
          { path: "deployment-gate/sources", element: <SourcesPage /> },
          { path: "deployment-gate/models/:id", element: <ModelDetailPage /> },
          { path: "diagnostics", element: <DiagnosticsPage /> },
          { path: "debug", element: <RequestDebugPage /> },
          { path: "alerts", element: <AlertsPage /> },
          { index: true, element: <Navigate to="/results" replace /> },
          { path: "results", element: <ResultsPage /> },
          { path: "connections", element: <ConnectionsPage /> },
          { path: "mcp-servers", element: <McpServersPage /> },
          { path: "skills", element: <SkillsPage /> },
          {
            path: "me",
            element: <MeLayout />,
            children: [
              { index: true, element: <Navigate to="/me/profile" replace /> },
              { path: "profile", element: <ProfilePage /> },
              { path: "security", element: <SecurityPage /> },
              { path: "notifications", element: <MeNotificationsPage /> },
            ],
          },
          { path: "settings", element: <SettingsPage /> },
          { path: "settings/notifications", element: <Navigate to="/me/notifications" replace /> },
          { path: "settings/prometheus-datasources", element: <DatasourcesPage /> },
          { path: "settings/llm-judge-providers", element: <LlmJudgeProvidersPage /> },
          { path: "playground", element: <Navigate to="/playground/agent" replace /> },
          { path: "playground/chat", element: <Navigate to="/playground/agent" replace /> },
          { path: "playground/chat/compare", element: <ChatComparePage /> },
          { path: "playground/image", element: <ImagePage /> },
          { path: "playground/audio", element: <AudioPage /> },
          { path: "playground/embeddings", element: <EmbeddingsPage /> },
          { path: "playground/rerank", element: <RerankPage /> },
          { path: "playground/agent", element: <AgentPage /> },
          { path: "dev/charts", element: <DevChartsPage /> },
          { path: "dev/deployments", element: <DeploymentRecipesPage /> },
          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
