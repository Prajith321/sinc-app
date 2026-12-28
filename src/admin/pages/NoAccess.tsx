import { Lock } from 'lucide-react';
import { Empty } from '../ui';

export function NoAccess() {
  return <Empty icon={Lock} title="Your role cannot open this">If you need it for your work, ask an owner.</Empty>;
}
