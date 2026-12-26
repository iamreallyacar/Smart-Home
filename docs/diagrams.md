# Project Diagrams

> Generated automatically by `./diagrams` (`scripts/generate-diagrams.mjs`). Do not edit by hand.

## Module Dependencies

```mermaid
flowchart LR
  subgraph shared["shared/"]
    shared_src_index_ts["index.ts"]
  end
  subgraph server["server/"]
    server_src_app_ts["app.ts"]
    server_src_automations_ts["automations.ts"]
    server_src_defaults_ts["defaults.ts"]
    server_src_httpHelpers_ts["httpHelpers.ts"]
    server_src_index_ts["index.ts"]
    server_src_physics_ts["physics.ts"]
    server_src_sseHub_ts["sseHub.ts"]
    server_src_store_ts["store.ts"]
    server_src_validation_ts["validation.ts"]
  end
  subgraph web_api["web/src/api/"]
    web_src_api_client_ts["client.ts"]
    web_src_api_useHomeState_tsx["useHomeState.tsx"]
  end
  subgraph web_panel["web/src/panel/"]
    web_src_panel_AutomationPanels_tsx["AutomationPanels.tsx"]
    web_src_panel_EnergyCard_tsx["EnergyCard.tsx"]
    web_src_panel_PanelApp_tsx["PanelApp.tsx"]
    web_src_panel_RoomDeviceGrid_tsx["RoomDeviceGrid.tsx"]
    web_src_panel_TelemetryChart_tsx["TelemetryChart.tsx"]
  end
  subgraph web_scene["web/src/scene/"]
    web_src_scene_SceneApp_tsx["SceneApp.tsx"]
    web_src_scene_bedroomScene_ts["bedroomScene.ts"]
    web_src_scene_bedroomViewport_ts["bedroomViewport.ts"]
    web_src_scene_daylight_ts["daylight.ts"]
    web_src_scene_deviceBuilders_ts["deviceBuilders.ts"]
    web_src_scene_sceneConstants_ts["sceneConstants.ts"]
  end
  subgraph web_app["web/src/"]
    web_src_SplitView_tsx["SplitView.tsx"]
    web_src_main_tsx["main.tsx"]
  end

  server_src_app_ts --> server_src_httpHelpers_ts
  server_src_app_ts --> server_src_sseHub_ts
  server_src_app_ts --> server_src_store_ts
  server_src_app_ts --> shared_src_index_ts
  server_src_automations_ts --> server_src_defaults_ts
  server_src_automations_ts --> shared_src_index_ts
  server_src_defaults_ts --> server_src_physics_ts
  server_src_defaults_ts --> server_src_validation_ts
  server_src_defaults_ts --> shared_src_index_ts
  server_src_httpHelpers_ts --> server_src_store_ts
  server_src_index_ts --> server_src_app_ts
  server_src_physics_ts --> shared_src_index_ts
  server_src_sseHub_ts --> shared_src_index_ts
  server_src_store_ts --> server_src_automations_ts
  server_src_store_ts --> server_src_defaults_ts
  server_src_store_ts --> server_src_physics_ts
  server_src_store_ts --> server_src_validation_ts
  server_src_store_ts --> shared_src_index_ts
  server_src_validation_ts --> shared_src_index_ts
  web_src_SplitView_tsx --> web_src_panel_PanelApp_tsx
  web_src_SplitView_tsx --> web_src_scene_SceneApp_tsx
  web_src_api_client_ts --> shared_src_index_ts
  web_src_api_useHomeState_tsx --> shared_src_index_ts
  web_src_api_useHomeState_tsx --> web_src_api_client_ts
  web_src_main_tsx --> web_src_SplitView_tsx
  web_src_main_tsx --> web_src_api_useHomeState_tsx
  web_src_main_tsx --> web_src_panel_PanelApp_tsx
  web_src_main_tsx --> web_src_scene_SceneApp_tsx
  web_src_panel_AutomationPanels_tsx --> shared_src_index_ts
  web_src_panel_EnergyCard_tsx --> shared_src_index_ts
  web_src_panel_PanelApp_tsx --> shared_src_index_ts
  web_src_panel_PanelApp_tsx --> web_src_api_useHomeState_tsx
  web_src_panel_PanelApp_tsx --> web_src_panel_AutomationPanels_tsx
  web_src_panel_PanelApp_tsx --> web_src_panel_EnergyCard_tsx
  web_src_panel_PanelApp_tsx --> web_src_panel_RoomDeviceGrid_tsx
  web_src_panel_PanelApp_tsx --> web_src_panel_TelemetryChart_tsx
  web_src_panel_RoomDeviceGrid_tsx --> shared_src_index_ts
  web_src_panel_TelemetryChart_tsx --> shared_src_index_ts
  web_src_scene_SceneApp_tsx --> shared_src_index_ts
  web_src_scene_SceneApp_tsx --> web_src_api_useHomeState_tsx
  web_src_scene_SceneApp_tsx --> web_src_scene_bedroomScene_ts
  web_src_scene_SceneApp_tsx --> web_src_scene_bedroomViewport_ts
  web_src_scene_bedroomScene_ts --> shared_src_index_ts
  web_src_scene_bedroomScene_ts --> web_src_scene_daylight_ts
  web_src_scene_bedroomScene_ts --> web_src_scene_deviceBuilders_ts
  web_src_scene_bedroomScene_ts --> web_src_scene_sceneConstants_ts
  web_src_scene_bedroomViewport_ts --> web_src_scene_bedroomScene_ts
  web_src_scene_daylight_ts --> shared_src_index_ts
  web_src_scene_daylight_ts --> web_src_scene_sceneConstants_ts
  web_src_scene_deviceBuilders_ts --> web_src_scene_sceneConstants_ts
  web_src_scene_sceneConstants_ts --> shared_src_index_ts
```

## HTTP API Surface

```mermaid
flowchart LR
  Client["Web Client / API Caller"]
  R1["PATCH /api/devices/:id"]
  Client --> R1
  R2["GET /api/events"]
  Client --> R2
  R3["GET /api/health"]
  Client --> R3
  R4["GET /api/history"]
  Client --> R4
  R5["GET /api/home"]
  Client --> R5
  R6["PATCH /api/rules/:id"]
  Client --> R6
  R7["POST /api/scenes/:id/apply"]
  Client --> R7
  R8["PATCH /api/sim"]
  Client --> R8
```

## SQLite Schema

```mermaid
erDiagram
  home_sessions {
    TEXT session_id PK
    INTEGER schema_version
    TEXT state_json
    INTEGER last_seen_at
  }
  schema_migrations {
    INTEGER version PK
    INTEGER applied_at
  }
  telemetry_samples {
    TEXT session_id PK
    TEXT room_id PK
    INTEGER sim_timestamp PK
    REAL room_temp_c
    REAL outdoor_temp_c
  }
  home_sessions ||--o{ telemetry_samples : "session_id"
```
