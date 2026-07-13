// MCP (Model Context Protocol) server for Steel.
//
// Exposes the *current canvas* as an MCP server over Streamable HTTP on
// 127.0.0.1 (localhost-only) guarded by a random token in the URL path.
// An external agent (Claude Code, Claude Desktop, etc.) connects and drives
// the canvas: create nodes/folders, fill them, link disk files, create new
// files, read files, create SVG nodes.
//
// The canonical graph state lives in the frontend (Yjs/Zustand). The Rust
// server owns the socket and the JSON-RPC protocol; every `tools/call` is
// bridged to the frontend via a Tauri event (`mcp-tool-call`) and the result
// is awaited on a oneshot channel resolved by the `mcp_tool_result` command.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::Mutex;
use std::time::Duration;

use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

const MCP_PROTOCOL_VERSION: &str = "2024-11-05";
const TOOL_TIMEOUT_SECS: u64 = 30;
const DEFAULT_PORT: u16 = 4123;

/// Managed Tauri state for the MCP server.
pub struct McpState {
    /// Outstanding tool calls awaiting a frontend response, keyed by request id.
    pub pending: Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>>,
    /// Running server handle (None when stopped).
    pub running: Mutex<Option<RunningServer>>,
}

impl Default for McpState {
    fn default() -> Self {
        McpState {
            pending: Arc::new(Mutex::new(HashMap::new())),
            running: Mutex::new(None),
        }
    }
}

pub struct RunningServer {
    pub port: u16,
    pub token: String,
    shutdown: Option<oneshot::Sender<()>>,
}

#[derive(Clone)]
struct BridgeCtx {
    app: AppHandle,
    pending: Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>>,
    token: String,
}

#[derive(serde::Serialize)]
pub struct McpConnectInfo {
    pub url: String,
    pub port: u16,
    pub token: String,
    pub running: bool,
}

/// Start the MCP server (idempotent — returns existing info if already running).
/// An optional `token` lets the caller reuse a persisted token so the
/// connection URL stays stable across restarts; otherwise a random one is used.
#[tauri::command]
pub async fn start_mcp_server(
    app: AppHandle,
    state: tauri::State<'_, McpState>,
    token: Option<String>,
) -> Result<McpConnectInfo, String> {
    // Already running? Return current connection info (running token wins).
    {
        let guard = state.running.lock().map_err(|e| e.to_string())?;
        if let Some(server) = guard.as_ref() {
            return Ok(McpConnectInfo {
                url: format!("http://127.0.0.1:{}/mcp/{}", server.port, server.token),
                port: server.port,
                token: server.token.clone(),
                running: true,
            });
        }
    }

    let token = match token {
        Some(t) if !t.trim().is_empty() => t,
        _ => uuid::Uuid::new_v4().to_string(),
    };
    let ctx = BridgeCtx {
        app: app.clone(),
        pending: state.pending.clone(),
        token: token.clone(),
    };

    // Try the default port first, fall back to an ephemeral port.
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", DEFAULT_PORT)).await {
        Ok(l) => l,
        Err(_) => tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(|e| format!("Failed to bind MCP server: {}", e))?,
    };
    let port = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();

    let router = Router::new()
        .route("/mcp/:token", post(handle_rpc))
        .with_state(ctx);

    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

    tauri::async_runtime::spawn(async move {
        let server = axum::serve(listener, router).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        if let Err(e) = server.await {
            eprintln!("[mcp] server error: {}", e);
        }
    });

    {
        let mut guard = state.running.lock().map_err(|e| e.to_string())?;
        *guard = Some(RunningServer {
            port,
            token: token.clone(),
            shutdown: Some(shutdown_tx),
        });
    }

    Ok(McpConnectInfo {
        url: format!("http://127.0.0.1:{}/mcp/{}", port, token),
        port,
        token,
        running: true,
    })
}

/// Stop the MCP server. No-op if not running.
#[tauri::command]
pub fn stop_mcp_server(state: tauri::State<'_, McpState>) -> Result<(), String> {
    let mut guard = state.running.lock().map_err(|e| e.to_string())?;
    if let Some(mut server) = guard.take() {
        if let Some(tx) = server.shutdown.take() {
            let _ = tx.send(());
        }
    }
    // Drop any pending tool calls so their HTTP requests fail fast.
    if let Ok(mut pending) = state.pending.lock() {
        pending.clear();
    }
    Ok(())
}

/// Report the current MCP server status / connection info.
#[tauri::command]
pub fn mcp_status(state: tauri::State<'_, McpState>) -> Result<McpConnectInfo, String> {
    let guard = state.running.lock().map_err(|e| e.to_string())?;
    match guard.as_ref() {
        Some(server) => Ok(McpConnectInfo {
            url: format!("http://127.0.0.1:{}/mcp/{}", server.port, server.token),
            port: server.port,
            token: server.token.clone(),
            running: true,
        }),
        None => Ok(McpConnectInfo {
            url: String::new(),
            port: 0,
            token: String::new(),
            running: false,
        }),
    }
}

/// Resolve a pending tool call. Called by the frontend after executing a tool.
/// `result` is `{ ok: bool, data?: any, error?: string }`.
#[tauri::command]
pub fn mcp_tool_result(
    state: tauri::State<'_, McpState>,
    id: String,
    result: Value,
) -> Result<(), String> {
    let sender = {
        let mut pending = state.pending.lock().map_err(|e| e.to_string())?;
        pending.remove(&id)
    };
    if let Some(tx) = sender {
        let _ = tx.send(result);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// JSON-RPC handling
// ---------------------------------------------------------------------------

async fn handle_rpc(
    State(ctx): State<BridgeCtx>,
    Path(token): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    if token != ctx.token {
        return (StatusCode::UNAUTHORIZED, "invalid token").into_response();
    }

    // Support a single request object; batches are uncommon for these clients
    // but we degrade gracefully by handling arrays element-wise.
    if let Some(arr) = body.as_array() {
        let mut out = Vec::new();
        for item in arr {
            if let Some(resp) = handle_one(&ctx, item).await {
                out.push(resp);
            }
        }
        if out.is_empty() {
            return StatusCode::ACCEPTED.into_response();
        }
        return Json(Value::Array(out)).into_response();
    }

    match handle_one(&ctx, &body).await {
        Some(resp) => Json(resp).into_response(),
        // Notification (no id) — acknowledge with 202 and no body.
        None => StatusCode::ACCEPTED.into_response(),
    }
}

/// Handle a single JSON-RPC message. Returns `None` for notifications.
async fn handle_one(ctx: &BridgeCtx, msg: &Value) -> Option<Value> {
    let method = msg.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let id = msg.get("id").cloned();
    let params = msg.get("params").cloned().unwrap_or(Value::Null);

    // Notifications carry no id and expect no response.
    let is_notification = id.is_none();

    match method {
        "initialize" => {
            let client_version = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or(MCP_PROTOCOL_VERSION)
                .to_string();
            Some(ok_response(
                id,
                json!({
                    "protocolVersion": client_version,
                    "capabilities": { "tools": { "listChanged": false } },
                    "serverInfo": { "name": "steel-canvas", "version": "1.0.0" }
                }),
            ))
        }
        "notifications/initialized" | "notifications/cancelled" => None,
        "ping" => Some(ok_response(id, json!({}))),
        "tools/list" => Some(ok_response(id, json!({ "tools": tool_definitions() }))),
        "tools/call" => {
            let name = params
                .get("name")
                .and_then(|n| n.as_str())
                .unwrap_or("")
                .to_string();
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            let result = bridge_call(ctx, &name, args).await;
            match result {
                Ok(data) => Some(ok_response(
                    id,
                    json!({
                        "content": [{ "type": "text", "text": to_text(&data) }],
                        "isError": false
                    }),
                )),
                Err(err) => Some(ok_response(
                    id,
                    json!({
                        "content": [{ "type": "text", "text": err }],
                        "isError": true
                    }),
                )),
            }
        }
        _ => {
            if is_notification {
                None
            } else {
                Some(error_response(
                    id,
                    -32601,
                    &format!("Method not found: {}", method),
                ))
            }
        }
    }
}

/// Bridge a tool call to the frontend and await its result.
async fn bridge_call(ctx: &BridgeCtx, tool: &str, args: Value) -> Result<Value, String> {
    let req_id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel::<Value>();

    {
        let mut pending = ctx
            .pending
            .lock()
            .map_err(|e| format!("lock error: {}", e))?;
        pending.insert(req_id.clone(), tx);
    }

    ctx.app
        .emit(
            "mcp-tool-call",
            json!({ "id": req_id, "tool": tool, "args": args }),
        )
        .map_err(|e| format!("emit failed: {}", e))?;

    let res = tokio::time::timeout(Duration::from_secs(TOOL_TIMEOUT_SECS), rx).await;

    // Clean up on timeout / channel drop.
    match res {
        Ok(Ok(value)) => {
            let ok = value.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            if ok {
                Ok(value.get("data").cloned().unwrap_or(Value::Null))
            } else {
                Err(value
                    .get("error")
                    .and_then(|e| e.as_str())
                    .unwrap_or("tool execution failed")
                    .to_string())
            }
        }
        Ok(Err(_)) => {
            Err("frontend disconnected before responding".to_string())
        }
        Err(_) => {
            if let Ok(mut pending) = ctx.pending.lock() {
                pending.remove(&req_id);
            }
            Err(format!(
                "tool '{}' timed out after {}s (is the Steel window open?)",
                tool, TOOL_TIMEOUT_SECS
            ))
        }
    }
}

fn ok_response(id: Option<Value>, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id.unwrap_or(Value::Null), "result": result })
}

fn error_response(id: Option<Value>, code: i64, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id.unwrap_or(Value::Null),
        "error": { "code": code, "message": message }
    })
}

/// Render bridge data as the text payload of an MCP tool result.
fn to_text(data: &Value) -> String {
    match data {
        Value::String(s) => s.clone(),
        Value::Null => "ok".to_string(),
        other => serde_json::to_string_pretty(other).unwrap_or_else(|_| other.to_string()),
    }
}

// ---------------------------------------------------------------------------
// Tool schemas (execution happens in the frontend bridge)
// ---------------------------------------------------------------------------

fn tool_definitions() -> Value {
    json!([
        {
            "name": "list_nodes",
            "description": "List all nodes on the current canvas with their id, name, type, position, filePath, folderId and summary.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "get_node",
            "description": "Get full details of a single node by id, including its text content (summary).",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"]
            }
        },
        {
            "name": "list_folders",
            "description": "List all folders on the canvas (id, name, position, size).",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "create_text_node",
            "description": "Create a text/markdown node with a title and body content. Returns the new node id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "Title of the node" },
                    "content": { "type": "string", "description": "Body text / markdown" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "folderId": { "type": "string" },
                    "color": { "type": "string" },
                    "tags": { "type": "array", "items": { "type": "string" } }
                },
                "required": ["name"]
            }
        },
        {
            "name": "create_node",
            "description": "Create a generic node of any type (default, md, terminal, sketch, web). Returns the new node id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "type": { "type": "string" },
                    "summary": { "type": "string" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "folderId": { "type": "string" },
                    "color": { "type": "string" }
                },
                "required": ["name"]
            }
        },
        {
            "name": "update_node",
            "description": "Update fields of an existing node (name, summary/content, color, type, position, tags, folderId).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string" },
                    "name": { "type": "string" },
                    "summary": { "type": "string" },
                    "color": { "type": "string" },
                    "type": { "type": "string" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "folderId": { "type": "string" },
                    "tags": { "type": "array", "items": { "type": "string" } }
                },
                "required": ["id"]
            }
        },
        {
            "name": "delete_node",
            "description": "Delete a node (and its connected edges) by id.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"]
            }
        },
        {
            "name": "create_folder",
            "description": "Create a folder (a rectangular region) on the canvas. Returns the new folder id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "w": { "type": "number" },
                    "h": { "type": "number" },
                    "color": { "type": "string" }
                },
                "required": ["name"]
            }
        },
        {
            "name": "create_edge",
            "description": "Link two nodes with an edge. Returns the new edge id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "source": { "type": "string" },
                    "target": { "type": "string" }
                },
                "required": ["source", "target"]
            }
        },
        {
            "name": "delete_edge",
            "description": "Delete an edge by id.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"]
            }
        },
        {
            "name": "link_file",
            "description": "Create a node linked to an existing file on disk (by absolute path). The node type is inferred from the file extension. Returns the new node id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Absolute path to the file" },
                    "name": { "type": "string" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "folderId": { "type": "string" }
                },
                "required": ["path"]
            }
        },
        {
            "name": "create_file",
            "description": "Write a new text file to disk at the given absolute path and create a node linked to it. Returns the new node id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Absolute path of the file to create" },
                    "content": { "type": "string" },
                    "name": { "type": "string" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "folderId": { "type": "string" }
                },
                "required": ["path", "content"]
            }
        },
        {
            "name": "read_file",
            "description": "Read a UTF-8 text file from disk and return its contents.",
            "inputSchema": {
                "type": "object",
                "properties": { "path": { "type": "string" } },
                "required": ["path"]
            }
        },
        {
            "name": "read_file_base64",
            "description": "Read any file from disk and return its contents base64-encoded (for binary files like images/pdf).",
            "inputSchema": {
                "type": "object",
                "properties": { "path": { "type": "string" } },
                "required": ["path"]
            }
        },
        {
            "name": "create_svg_node",
            "description": "Create an SVG node from raw SVG markup. The SVG is saved to a file and rendered on the canvas. Returns the new node id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "svg": { "type": "string", "description": "Full SVG markup, e.g. <svg ...>...</svg>" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "folderId": { "type": "string" }
                },
                "required": ["name", "svg"]
            }
        },
        {
            "name": "get_note_content",
            "description": "Read the full block document of a node as markdown (headings, lists, tables, images, code). Falls back to the plain summary for nodes that were never edited with blocks.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string", "description": "Node id" } },
                "required": ["id"]
            }
        },
        {
            "name": "set_note_content",
            "description": "Replace the block document of a node with the given markdown (supports headings, lists, tables, code fences). Live-syncs to any open editor and to P2P peers. Not allowed on file-linked nodes.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Node id" },
                    "markdown": { "type": "string", "description": "New note content as markdown" }
                },
                "required": ["id", "markdown"]
            }
        },
        {
            "name": "append_to_note",
            "description": "Append markdown content at the end of a node's block document, keeping the existing content. Not allowed on file-linked nodes.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Node id" },
                    "markdown": { "type": "string", "description": "Markdown to append" }
                },
                "required": ["id", "markdown"]
            }
        }
    ])
}
