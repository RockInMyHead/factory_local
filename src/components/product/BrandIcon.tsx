import { cn } from '@/lib/utils';

import ai_agent from '@/assets/open-factory-icons/ai-agent.png';
import alert from '@/assets/open-factory-icons/alert.png';
import analytics from '@/assets/open-factory-icons/analytics.png';
import documents from '@/assets/open-factory-icons/documents.png';
import employees from '@/assets/open-factory-icons/employees.png';
import integrations from '@/assets/open-factory-icons/integrations.png';
import inventory from '@/assets/open-factory-icons/inventory.png';
import movements from '@/assets/open-factory-icons/movements.png';
import packageIcon from '@/assets/open-factory-icons/package.png';
import pallet from '@/assets/open-factory-icons/pallet.png';
import printer from '@/assets/open-factory-icons/printer.png';
import production from '@/assets/open-factory-icons/production.png';
import qr_code from '@/assets/open-factory-icons/qr-code.png';
import rack from '@/assets/open-factory-icons/rack.png';
import receiving from '@/assets/open-factory-icons/receiving.png';
import scan_qr from '@/assets/open-factory-icons/scan-qr.png';
import settings from '@/assets/open-factory-icons/settings.png';
import shipping from '@/assets/open-factory-icons/shipping.png';
import tracking from '@/assets/open-factory-icons/tracking.png';
import warehouse from '@/assets/open-factory-icons/warehouse.png';

const icons = {
  'ai-agent': ai_agent,
  'alert': alert,
  'analytics': analytics,
  'documents': documents,
  'employees': employees,
  'integrations': integrations,
  'inventory': inventory,
  'movements': movements,
  'package': packageIcon,
  'pallet': pallet,
  'printer': printer,
  'production': production,
  'qr-code': qr_code,
  'rack': rack,
  'receiving': receiving,
  'scan-qr': scan_qr,
  'settings': settings,
  'shipping': shipping,
  'tracking': tracking,
  'warehouse': warehouse,
};

export type BrandIconName = keyof typeof icons;

export function BrandIcon({ name, size = 18, className }: { name: BrandIconName; size?: number; className?: string }) {
  return (
    <img
      src={icons[name]}
      alt=""
      aria-hidden="true"
      draggable={false}
      width={size}
      height={size}
      className={cn('shrink-0 object-contain', className)}
    />
  );
}
