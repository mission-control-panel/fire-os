/** Assistant route (React port): consent-driven chat assistant. */
import { useEffect, useState } from 'react';
import { escapeHtml } from '@/lib/sanitize';
import { showToast } from '@/modules/ui/Toast';
import { Button, Card, CardBody, CardHeader, CardTitle } from '@/app/ui';

export function AssistantRoute() {
  const [authStatus, setAuthStatus] = useState<'loading' | 'signed-in' | 'signed-out'>('loading');
  const [conversationActive, setConversationActive] = useState<boolean>(false);
  const [messages, setMessages] = useState<Array<{role: 'user' | 'assistant'; content: string}>>([]);
  const [input, setInput] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    async function initAssistant() {
      try {
        // Initialize the assistant module - just mark as initialized for now
        setAuthStatus('signed-in');
        setConversationActive(true);
      } catch (err) {
        console.error('Assistant initialization error:', err);
        setAuthStatus('signed-out');
      }
    }
    initAssistant();
  }, []);

  const handleSend = async () => {
    if (!input.trim() || loading || !conversationActive) return;
    const text = escapeHtml(input);
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setInput('');
    setLoading(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 500));
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: `Received: ${text}` },
      ]);
    } catch (err) {
      console.error('Assistant message error:', err);
      showToast('Failed to process message', 3000);
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = () => {
    setAuthStatus('signed-out');
    setConversationActive(false);
    setMessages([]);
  };

  if (authStatus === 'loading') {
    return (
      <div className="assistant-container">
        <p>Initializing assistant...</p>
      </div>
    );
  }

  if (authStatus === 'signed-out') {
    return (
      <div className="assistant-container">
        <p>Please sign in to use the assistant.</p>
        <Button onClick={handleLogout}>Sign in</Button>
      </div>
    );
  }

  return (
    <div className="assistant-container">
      <Card>
        <CardHeader>
          <CardTitle>Assistant</CardTitle>
        </CardHeader>
        <CardBody>
          <div className="assistant-messages" style={{ height: '300px', overflowY: 'auto' }}>
            {messages.map((msg, idx) => (
              <div key={idx} style={{ marginBottom: '1rem', display: 'flex', justifyContent: msg.role === 'assistant' ? 'flex-end' : 'flex-start' }}>
                <div style={{ padding: '0.5rem 0.75rem', borderRadius: '0.5rem', maxWidth: '80%', background: msg.role === 'assistant' ? '#e2e8f0' : '#d1d9e1', color: msg.role === 'assistant' ? '#1e293b' : '#334155' }}>
                  {msg.content}
                </div>
              </div>
            ))}
          </div>
          <div className="assistant-input" style={{ display: 'flex', marginTop: '0.5rem' }}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder="Send a message..."
              disabled={!conversationActive || loading}
              style={{ flex: 1, padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #94a3b8' }}
            />
            <Button onClick={handleSend} disabled={!conversationActive || loading}>
              Send
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}