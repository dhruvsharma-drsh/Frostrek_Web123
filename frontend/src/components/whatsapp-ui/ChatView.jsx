import { useEffect, useRef, useState } from 'react';
import { Send, Smile, Paperclip, Mic, Square, Trash2, Check, Play } from 'lucide-react';
import { sendHumanMessage, uploadAudioMessage, MEDIA_URL } from './api';

const StatusTick = ({ status }) => {
  const isDelivered = status === 'delivered' || status === 'read';
  const color = "#8696a0";

  return (
    <svg viewBox="0 0 16 15" width="16" height="15" style={{ display: 'inline-block', verticalAlign: 'middle', marginLeft: '4px' }}>
      <path 
        fill={color} 
        d="M15.01 3.316l-.478-.372a.365.365 0 0 0-.51.063L8.666 9.879a.32.32 0 0 1-.484.033l-.358-.325a.319.319 0 0 0-.484.032l-.378.483a.418.418 0 0 0 .036.541l1.32 1.266c.143.14.361.125.484-.033l6.272-8.048a.366.366 0 0 0-.064-.512z"
      />
      {isDelivered && (
        <path 
          fill={color} 
          d="M11.01 3.316l-.478-.372a.365.365 0 0 0-.51.063L4.666 9.879a.32.32 0 0 1-.484.033L1.891 7.74a.319.319 0 0 0-.484.032l-.378.483a.418.418 0 0 0 .036.541l2.294 2.2a.32.32 0 0 0 .484-.033l6.272-8.048a.365.365 0 0 0-.063-.51z"
        />
      )}
    </svg>
  );
};

const VoicePlayer = ({ url }) => {
  const audioRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
    } else {
      audioRef.current.play();
    }
  };

  const onTimeUpdate = () => {
    setCurrentTime(audioRef.current.currentTime);
  };

  const onLoadedMetadata = () => {
    setDuration(audioRef.current.duration);
  };

  const onPlay = () => setIsPlaying(true);
  const onPause = () => setIsPlaying(false);
  const onEnded = () => {
    setIsPlaying(false);
    setCurrentTime(0);
  };

  const formatTime = (s) => {
    if (typeof s !== 'number' || s === Infinity || isNaN(s) || s < 0) return "0:00";
    const mins = Math.floor(s / 60);
    const secs = Math.floor(s % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
  };

  return (
    <div className="wa-voice-player">
      <div className="wa-voice-controls">
        <button type="button" onClick={togglePlay} className="wa-voice-play-btn">
          {isPlaying ? <Square size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
        </button>
      </div>
      <div className="wa-voice-info">
        <div className="wa-voice-waveform-placeholder">
          <div className="wa-voice-progress-bg">
            <div 
              className="wa-voice-progress-fill" 
              style={{ width: `${(duration && duration !== Infinity) ? (currentTime / duration) * 100 : 0}%` }} 
            />
          </div>
        </div>
        <div className="wa-voice-meta">
          <span className="wa-voice-duration">{formatTime(isPlaying ? currentTime : (duration || 0))}</span>
        </div>
      </div>
      <audio 
        ref={audioRef} 
        src={url} 
        onTimeUpdate={onTimeUpdate} 
        onLoadedMetadata={onLoadedMetadata} 
        onPlay={onPlay} 
        onPause={onPause} 
        onEnded={onEnded} 
        hidden 
      />
    </div>
  );
};

export default function ChatView({ contact, messages, onSendMessage }) {
  const scrollRef = useRef(null);
  const [inputText, setInputText] = useState('');
  const inputRef = useRef(null);

  // Voice Recording State
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [micError, setMicError] = useState('');
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const timerRef = useRef(null);
  const cancelRecordingRef = useRef(false);

  // Keep scroll at bottom
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  // Focus input when switching contacts or when recording ends
  useEffect(() => {
    if (inputRef.current && !isRecording) {
      inputRef.current.focus();
    }
  }, [contact?.id, isRecording]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  // Auto-clear mic error
  useEffect(() => {
    if (micError) {
      const t = setTimeout(() => setMicError(''), 5000);
      return () => clearTimeout(t);
    }
  }, [micError]);

  if (!contact) return null;

  const handleSend = (e) => {
    e.preventDefault();
    const text = inputText.trim();
    if (!text) return;

    const optimisticMsg = {
      id: Date.now(),
      content: text,
      direction: 'outbound',
      source: 'human',
      timestamp: new Date().toISOString(),
      status: 'sending'
    };

    if (onSendMessage) onSendMessage(optimisticMsg);
    setInputText('');
    
    // Explicitly focus input immediately for rapid typing
    if (inputRef.current) inputRef.current.focus();

    // Fire-and-forget: don't block the UI with sending state
    sendHumanMessage(contact.id, text).catch(err => {
      console.error('Send failed:', err);
    });
  };

  // --- Voice Recording Logic ---
  const startRecording = async () => {
    setMicError('');
    setIsRecording(true); // Switch UI immediately for instant feedback
    try {
      const stream = await Promise.race([
        navigator.mediaDevices.getUserMedia({ audio: true }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Permission prompt ignored or timed out. Please allow microphone access.')), 8000))
      ]);
      // Prefer formats closest to WhatsApp's native voice format (ogg/opus)
      const preferredMimeTypes = [
        'audio/ogg;codecs=opus',
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
      ];
      let mimeType = '';
      for (const mt of preferredMimeTypes) {
        if (MediaRecorder.isTypeSupported(mt)) {
          mimeType = mt;
          break;
        }
      }
      console.log('🎙️ Recording with MIME type:', mimeType || 'browser default');
      
      const options = mimeType ? { mimeType } : {};
      const mediaRecorder = new MediaRecorder(stream, options);
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        clearInterval(timerRef.current);
        setRecordingTime(0);

        if (cancelRecordingRef.current) {
          setIsRecording(false);
          return;
        }

        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType || 'audio/webm' });
        if (audioBlob.size < 500) {
          setIsRecording(false);
          return;
        }

        const optimisticMsg = {
          id: Date.now(),
          content: '[Voice Note] Sending audio...',
          direction: 'outbound',
          source: 'human',
          timestamp: new Date().toISOString(),
          status: 'sending'
        };
        if (onSendMessage) onSendMessage(optimisticMsg);

        try {
          await uploadAudioMessage(contact.id, audioBlob);
        } catch (err) {
          console.error('Audio upload failed:', err);
          setMicError('Failed to send audio. Please try again.');
        }
      };

      mediaRecorder.start(250); // collect data every 250ms for reliability
      mediaRecorderRef.current = mediaRecorder;

      let seconds = 0;
      timerRef.current = setInterval(() => {
        seconds++;
        setRecordingTime(seconds);
      }, 1000);

    } catch (err) {
      console.error('Microphone access denied:', err);
      let errMsg = '';
      if (err.name === 'NotAllowedError') {
        errMsg = 'Microphone access denied. Please allow microphone in browser settings.';
      } else if (err.name === 'NotFoundError') {
        errMsg = 'No microphone found. Please connect a microphone.';
      } else {
        errMsg = 'Microphone access disabled or requires HTTPS. Error: ' + err.message;
      }
      setMicError(errMsg);
      setIsRecording(false); // Revert UI if permission fails
      alert(errMsg); // FORCE the user to see the browser error if it happens
    }
  };

  const stopRecordingAndSend = () => {
    cancelRecordingRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    // setIsRecording(false) is handled in onstop or when upload completes, but UI feedback is good
    setIsRecording(false);
  };

  const cancelRecording = () => {
    cancelRecordingRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const formatRecordingTime = (s) => {
    const mins = Math.floor(s / 60).toString().padStart(2, '0');
    const secs = (s % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
  };

  const getSourceLabel = (msg) => {
    if (msg.direction === 'inbound') return null;
    if (msg.source === 'bot') return '🤖 AI Bot';
    return null;
  };

  const renderMessageContent = (msg) => {
    const { content, mediaUrl } = msg;
    if (typeof content !== 'string') return content;
    
    const isVoiceNote = content.startsWith('[Voice Note]');
    let textToProcess = content;
    
    if (isVoiceNote) {
      textToProcess = content.replace('[Voice Note]', '').trim();
    }
    
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = textToProcess.split(urlRegex);
    
    const renderedText = (
      <span className="message-text">
        {parts.map((part, i) => {
          if (part.match(urlRegex)) {
            return (
              <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="message-link">
                {part}
              </a>
            );
          }
          return <span key={i} style={{ whiteSpace: 'pre-wrap' }}>{part}</span>;
        })}
      </span>
    );

    if (isVoiceNote || msg.messageType === 'audio') {
      return (
        <div className="voice-note-container">
          {(isVoiceNote || textToProcess) && (
            <>
              <div className="voice-note-header">
                <Mic size={14} /> Voice Note Transcription
              </div>
              <div className="voice-note-body">
                {renderedText}
              </div>
            </>
          )}
          {mediaUrl && (
            <div className="voice-note-player-wrapper">
              <VoicePlayer url={`${MEDIA_URL}${mediaUrl}`} />
            </div>
          )}
        </div>
      );
    }
    
    return renderedText;
  };

  return (
    <div className="chat-area-wrapper">
      <div className="chat-bg"></div>
      
      <div className="chat-messages" ref={scrollRef}>
        
        {messages.length > 0 && (
          <div className="day-divider">
            <span className="day-bubble">TODAY</span>
          </div>
        )}

        {messages.map((msg, idx) => {
          const isOutbound = msg.direction === 'outbound';
          const time = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          const sourceLabel = getSourceLabel(msg);
          
          return (
            <div key={msg.id || idx} className={`message ${isOutbound ? 'outbound' : 'inbound'}`}>
              <div className="message-bubble">
                {sourceLabel && (
                  <div className="bot-label">{sourceLabel}</div>
                )}
                <div className="message-content">
                  {renderMessageContent(msg)}
                  <div className="message-time-container">
                    <span className="message-time">{time}</span>
                    {isOutbound && <StatusTick status={msg.status || 'read'} />}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
        
        {messages.length === 0 && (
          <div className="day-divider">
            <span className="day-bubble" style={{ backgroundColor: '#ffeba6', color: '#685d39', padding: '10px 14px', textAlign: 'center', lineHeight: '1.4' }}>
              Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them. Click to learn more.
            </span>
          </div>
        )}
      </div>

      {micError && (
        <div style={{ background: '#ef4444', color: 'white', padding: '8px 16px', fontSize: '13px', textAlign: 'center' }}>
          {micError}
        </div>
      )}

      <form onSubmit={handleSend} className="compose-bar">
        {isRecording ? (
          <>
            <div className="compose-icons">
              <button type="button" onClick={cancelRecording} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: '0 8px' }}>
                <Trash2 size={24} />
              </button>
            </div>
            
            <div className="compose-input-wrapper" style={{ justifyContent: 'flex-start', paddingLeft: '20px', background: 'transparent' }}>
              <div className="recording-indicator">
                <span className="recording-dot"></span>
                <span className="recording-timer">{formatRecordingTime(recordingTime)}</span>
              </div>
            </div>

            <div className="compose-send-wrapper">
              <button type="button" className="compose-send" onClick={stopRecordingAndSend} style={{ background: '#00a884', color: 'white', borderRadius: '50%', width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Check size={20} />
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="compose-icons">
              <Smile size={24} style={{ cursor: 'pointer' }} />
              <Paperclip size={24} style={{ cursor: 'pointer' }} />
            </div>
            
            <div className="compose-input-wrapper" style={{ cursor: 'text' }}>
              <input
                ref={inputRef}
                type="text"
                placeholder="Type a message"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                className="compose-input"
              />
            </div>

            <div className="compose-send-wrapper">
              {inputText.trim() ? (
                <button type="submit" className="compose-send">
                  <Send size={24} color="var(--wa-text-secondary)" />
                </button>
              ) : (
                <button type="button" className="compose-send" onClick={startRecording}>
                  <Mic size={24} />
                </button>
              )}
            </div>
          </>
        )}
      </form>
    </div>
  );
}
