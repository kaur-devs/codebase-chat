import { useState, useEffect, useCallback } from 'react';
import Sidebar from '../components/Sidebar';
import ChatPanel from '../components/ChatPanel';
import FileTree from '../components/FileTree';
import RepoInput from '../components/RepoInput';
import { useChat } from '../hooks/useChat';
import { apiGet, apiPost, apiPatch, apiDelete } from '../lib/api';

const ACTIVE = ['queued', 'indexing'];

export default function Home() {
  const [repos, setRepos] = useState([]);
  const [selectedRepoId, setSelectedRepoId] = useState(null);
  const [repoDetail, setRepoDetail] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [selectedConversation, setSelectedConversation] = useState(null);
  const [showRepoInput, setShowRepoInput] = useState(false);

  const { messages, isStreaming, sendMessage, stopStreaming, clearMessages, loadMessages } = useChat();

  // Derived, not stored: polling refreshes `repos`, so reading the selection
  // out of that array keeps status and progress live instead of frozen at
  // whatever they were when the user clicked.
  const selectedRepo = repos.find((r) => r.id === selectedRepoId) || null;

  const fetchRepos = useCallback(async () => {
    try {
      const data = await apiGet('/repos/');
      setRepos(data);
    } catch {
      // user may not be authenticated yet
    }
  }, []);

  useEffect(() => {
    fetchRepos();
  }, [fetchRepos]);

  // While any repo is queued or indexing, poll the list so the sidebar shows
  // live progress and flips to ready on its own. Stops once nothing is active.
  const hasActive = repos.some((r) => ACTIVE.includes(r.status));
  useEffect(() => {
    if (!hasActive) return;
    const id = setInterval(fetchRepos, 4000);
    return () => clearInterval(id);
  }, [hasActive, fetchRepos]);

  // Keyed on the id, not the object: the polled array hands back a new object
  // every few seconds, which would otherwise refetch on every tick.
  useEffect(() => {
    if (!selectedRepoId) {
      setConversations([]);
      setRepoDetail(null);
      return;
    }

    apiGet(`/repos/${selectedRepoId}`).then(setRepoDetail).catch(() => {});
    apiGet(`/chat/conversations/${selectedRepoId}`).then(setConversations).catch(() => {});
  }, [selectedRepoId]);

  function handleSelectRepo(repo) {
    setSelectedRepoId(repo.id);
    setSelectedConversation(null);
    clearMessages();
  }

  async function handleSelectConversation(conv) {
    setSelectedConversation(conv);
    try {
      const msgs = await apiGet(`/chat/messages/${conv.id}`);
      loadMessages(msgs, conv.id);
    } catch {
      // ignore
    }
  }

  function handleNewConversation() {
    setSelectedConversation(null);
    clearMessages();
  }

  async function handleDeleteConversation(convId) {
    try {
      await apiDelete(`/chat/conversations/${convId}`);
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      if (selectedConversation?.id === convId) {
        setSelectedConversation(null);
        clearMessages();
      }
    } catch {
      // leave the list as-is; the next poll or reselect will reconcile
    }
  }

  async function handleRenameConversation(convId, title) {
    try {
      const updated = await apiPatch(`/chat/conversations/${convId}`, { title });
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, title: updated.title } : c))
      );
    } catch {
      // ignore
    }
  }

  async function handleReindex(repoId) {
    try {
      await apiPost(`/repos/${repoId}/reindex`, {});
      setRepos((prev) =>
        prev.map((r) => (r.id === repoId ? { ...r, status: 'indexing', error: null } : r))
      );
    } catch {
      // ignore
    }
  }

  async function handleDeleteRepo(repoId) {
    try {
      await apiDelete(`/repos/${repoId}`);
      setRepos((prev) => prev.filter((r) => r.id !== repoId));
      if (selectedRepoId === repoId) {
        setSelectedRepoId(null);
        setRepoDetail(null);
        clearMessages();
      }
    } catch {
      // ignore
    }
  }

  function handleRepoIndexed(repo) {
    setRepos((prev) => [repo, ...prev]);
    setSelectedRepoId(repo.id);
    setShowRepoInput(false);
    clearMessages();
  }

  function handleSend(question) {
    if (!selectedRepo || selectedRepo.status !== 'ready') return;
    sendMessage(selectedRepo.id, question);
  }

  const repoName = selectedRepo ? `${selectedRepo.owner}/${selectedRepo.name}` : null;

  return (
    <div className="flex h-screen bg-zinc-950">
      <Sidebar
        repos={repos}
        selectedRepo={selectedRepo}
        onSelectRepo={handleSelectRepo}
        conversations={conversations}
        selectedConversation={selectedConversation}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        onDeleteConversation={handleDeleteConversation}
        onRenameConversation={handleRenameConversation}
        onDeleteRepo={handleDeleteRepo}
        onReindexRepo={handleReindex}
        onAddRepo={() => setShowRepoInput(true)}
      />

      <main className="flex-1 flex flex-col min-h-0">
        <ChatPanel
          messages={messages}
          isStreaming={isStreaming}
          onSend={handleSend}
          onStop={stopStreaming}
          repoName={repoName}
          repo={selectedRepo}
          onReindex={handleReindex}
        />

        {repoDetail?.file_tree && (
          <div className="border-t border-zinc-800">
            <FileTree treeString={repoDetail.file_tree} />
          </div>
        )}
      </main>

      {showRepoInput && (
        <RepoInput
          onIndexed={handleRepoIndexed}
          onClose={() => setShowRepoInput(false)}
        />
      )}
    </div>
  );
}
