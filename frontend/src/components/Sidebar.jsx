import { useState } from 'react';
import {
  Plus, MessageSquare, Trash2, GitBranch, ChevronDown, ChevronRight,
  LogOut, Loader2, AlertCircle, RotateCw, Pencil, Check, X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

function StatusBadge({ repo }) {
  const { status, embedded_count: done = 0, chunk_count: total = 0 } = repo;

  if (status === 'queued') {
    return <span className="text-[10px] text-zinc-500 shrink-0">queued</span>;
  }

  if (status === 'indexing') {
    const pct = total > 0 ? Math.round((done / total) * 100) : null;
    return (
      <span className="flex items-center gap-1 text-[10px] text-violet-400 shrink-0">
        <Loader2 size={10} className="animate-spin" />
        {pct === null ? 'indexing' : `${pct}%`}
      </span>
    );
  }

  if (status === 'failed') {
    return (
      <span className="flex items-center gap-1 text-[10px] text-red-400 shrink-0">
        <AlertCircle size={10} />
        failed
      </span>
    );
  }

  return null;
}

export default function Sidebar({
  repos,
  selectedRepo,
  onSelectRepo,
  conversations,
  selectedConversation,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onRenameConversation,
  onDeleteRepo,
  onReindexRepo,
  onAddRepo,
}) {
  const { user, logout } = useAuth();
  const [expandedRepo, setExpandedRepo] = useState(null);
  const [confirmRepo, setConfirmRepo] = useState(null);
  const [editingConv, setEditingConv] = useState(null);
  const [draftTitle, setDraftTitle] = useState('');

  function startRename(conv) {
    setEditingConv(conv.id);
    setDraftTitle(conv.title);
  }

  function commitRename(convId) {
    const next = draftTitle.trim();
    if (next) onRenameConversation(convId, next);
    setEditingConv(null);
  }

  return (
    <aside className="w-72 h-screen flex flex-col bg-zinc-950 border-r border-zinc-800">
      <div className="p-4 border-b border-zinc-800">
        <h1 className="text-sm font-semibold text-zinc-100 tracking-tight">Codebase Chat</h1>
        <p className="text-xs text-zinc-500 mt-0.5">Ask questions about any repo</p>
      </div>

      <div className="p-3">
        <button
          onClick={onAddRepo}
          className="w-full flex items-center gap-2 px-3 py-2 text-sm text-zinc-300 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded-lg transition-colors cursor-pointer"
        >
          <Plus size={14} />
          Index new repo
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2">
        <p className="px-2 py-1.5 text-xs font-medium text-zinc-500 uppercase tracking-wider">
          Repositories
        </p>

        {repos.length === 0 && (
          <p className="px-3 py-4 text-xs text-zinc-600 text-center">
            No repos indexed yet
          </p>
        )}

        {repos.map((repo) => (
          <div key={repo.id} className="mb-1">
            <button
              onClick={() => {
                onSelectRepo(repo);
                setExpandedRepo(expandedRepo === repo.id ? null : repo.id);
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-sm rounded-lg transition-colors cursor-pointer ${
                selectedRepo?.id === repo.id
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-300'
              }`}
            >
              <GitBranch size={14} className="shrink-0 text-violet-400" />
              <span className="truncate flex-1 text-left">
                {repo.owner}/{repo.name}
              </span>
              <StatusBadge repo={repo} />
              {selectedRepo?.id === repo.id ? (
                <ChevronDown size={14} className="shrink-0 text-zinc-500" />
              ) : (
                <ChevronRight size={14} className="shrink-0 text-zinc-600" />
              )}
            </button>

            {repo.status === 'indexing' && repo.chunk_count > 0 && (
              <div className="mx-3 mt-1 h-0.5 bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-violet-500 transition-[width] duration-700"
                  style={{
                    width: `${Math.min(100, Math.round((repo.embedded_count / repo.chunk_count) * 100))}%`,
                  }}
                />
              </div>
            )}

            {expandedRepo === repo.id && (
              <div className="ml-5 mt-1 space-y-0.5">
                {repo.status === 'failed' && (
                  <>
                    {repo.error && (
                      <p className="px-3 py-1 text-[10px] text-red-400/80 leading-relaxed break-words">
                        {repo.error}
                      </p>
                    )}
                    <button
                      onClick={() => onReindexRepo(repo.id)}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-violet-400 hover:text-violet-300 hover:bg-zinc-900 rounded-md transition-colors cursor-pointer"
                    >
                      <RotateCw size={12} />
                      Resume indexing
                    </button>
                  </>
                )}

                <button
                  onClick={onNewConversation}
                  disabled={repo.status !== 'ready'}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-zinc-500 hover:text-zinc-300 hover:bg-zinc-900 rounded-md transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                >
                  <Plus size={12} />
                  New chat
                </button>

                {conversations.map((conv) => (
                  <div
                    key={conv.id}
                    className={`group flex items-center gap-1 pr-1 rounded-md transition-colors ${
                      selectedConversation?.id === conv.id
                        ? 'bg-zinc-800 text-zinc-200'
                        : 'text-zinc-500 hover:bg-zinc-900'
                    }`}
                  >
                    {editingConv === conv.id ? (
                      <div className="flex items-center gap-1 flex-1 px-3 py-1">
                        <input
                          value={draftTitle}
                          onChange={(e) => setDraftTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(conv.id);
                            if (e.key === 'Escape') setEditingConv(null);
                          }}
                          className="flex-1 min-w-0 bg-zinc-950 border border-violet-500/50 rounded px-1.5 py-0.5 text-xs text-zinc-200 outline-none"
                          autoFocus
                        />
                        <button
                          onClick={() => commitRename(conv.id)}
                          className="text-green-400 hover:text-green-300 cursor-pointer shrink-0"
                          title="Save"
                        >
                          <Check size={12} />
                        </button>
                        <button
                          onClick={() => setEditingConv(null)}
                          className="text-zinc-500 hover:text-zinc-300 cursor-pointer shrink-0"
                          title="Cancel"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          onClick={() => onSelectConversation(conv)}
                          className="flex items-center gap-2 flex-1 min-w-0 px-3 py-1.5 text-xs text-left hover:text-zinc-300 cursor-pointer"
                        >
                          <MessageSquare size={12} className="shrink-0" />
                          <span className="truncate">{conv.title}</span>
                        </button>
                        <button
                          onClick={() => startRename(conv)}
                          className="opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-zinc-300 transition-opacity cursor-pointer shrink-0 p-0.5"
                          title="Rename chat"
                        >
                          <Pencil size={11} />
                        </button>
                        <button
                          onClick={() => onDeleteConversation(conv.id)}
                          className="opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-red-400 transition-opacity cursor-pointer shrink-0 p-0.5"
                          title="Delete chat"
                        >
                          <Trash2 size={11} />
                        </button>
                      </>
                    )}
                  </div>
                ))}

                {conversations.length === 0 && repo.status === 'ready' && (
                  <p className="px-3 py-1 text-[10px] text-zinc-600">No chats yet</p>
                )}

                {confirmRepo === repo.id ? (
                  <div className="flex items-center gap-1 px-3 py-1.5">
                    <span className="text-[10px] text-zinc-400 flex-1">Delete repo?</span>
                    <button
                      onClick={() => {
                        onDeleteRepo(repo.id);
                        setConfirmRepo(null);
                      }}
                      className="text-[10px] text-red-400 hover:text-red-300 cursor-pointer font-medium"
                    >
                      Yes
                    </button>
                    <button
                      onClick={() => setConfirmRepo(null)}
                      className="text-[10px] text-zinc-500 hover:text-zinc-300 cursor-pointer"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setConfirmRepo(repo.id)}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-red-500/70 hover:text-red-400 hover:bg-zinc-900 rounded-md transition-colors cursor-pointer"
                  >
                    <Trash2 size={12} />
                    Remove repo
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {user && (
        <div className="p-3 border-t border-zinc-800 flex items-center gap-3">
          <img
            src={user.avatar_url}
            alt=""
            className="w-7 h-7 rounded-full"
          />
          <span className="text-xs text-zinc-400 truncate flex-1">{user.username}</span>
          <button
            onClick={logout}
            className="text-zinc-600 hover:text-zinc-400 transition-colors cursor-pointer"
            title="Sign out"
          >
            <LogOut size={14} />
          </button>
        </div>
      )}
    </aside>
  );
}
