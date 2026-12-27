import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { initialChannels } from '../data/mockData';

export interface ChannelItem {
  id: string;
  title?: string;
  name?: string;
  [key: string]: any;
}

export interface DomainItem {
  id: string;
  name: string;
  channels?: ChannelItem[];
  [key: string]: any;
}

export interface DomainProps {
  domain?: DomainItem | null;
  channels?: ChannelItem[];
  onSelectChannel: (channel: ChannelItem) => void;
  onBack?: () => void;
}

export default function Domain({ domain, channels = initialChannels, onSelectChannel, onBack }: DomainProps) {
  const domainName = domain ? domain.name : 'Domain';
  const displayChannels = domain?.channels || channels;

  return (
    <div className="main-content">
      <div className="content-card">
        {onBack && (
          <button type="button" className="back-btn sinc-back-link" onClick={onBack}>
            <ArrowLeft size={18} aria-hidden="true" />
            <span>All domains</span>
          </button>
        )}
        <h2 className="page-title">{domainName}</h2>
        <div className="list-container">
          {displayChannels.map((channel) => (
            <div
              key={channel.id}
              className="channel-card-item"
              role="button"
              tabIndex={0}
              onClick={() => onSelectChannel(channel)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectChannel(channel);
                }
              }}
            >
              <span className="channel-item-title">{channel.title}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
