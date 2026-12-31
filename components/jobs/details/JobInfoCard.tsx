'use client';

import type { ReactNode } from 'react';

import { JobFact } from '@/components/jobs/details/JobDetailsParts';
import { materialCard, materialHeading, materialLink } from '@/components/materials/materialStyles';
import QuotationDocumentLinks from '@/components/sales/QuotationDocumentLinks';
import { formatAmount } from '@/lib/materials/materialProfile';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';
import type { Job } from '@/store/api/endpoints/jobs';
import { useGetJobQuotationDocumentsQuery } from '@/store/hooks';

type JobContact = { label?: string; name?: string; number?: string; email?: string; designation?: string };

function contactsOf(value: unknown): JobContact[] {
  return Array.isArray(value) ? value.filter((entry): entry is JobContact => typeof entry === 'object' && entry !== null) : [];
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className={materialHeading}>{title}</h2>
      <div className="mt-1 text-sm">{children}</div>
    </section>
  );
}

/** Everything saved on the job itself. */
export default function JobInfoCard({ job }: { job: Job }) {
  const currencyCode = useCompanyCurrency();
  const { data: quotation } = useGetJobQuotationDocumentsQuery(job.id);
  const contacts = contactsOf(job.contactsJson);
  const lpoValue = Number(job.lpoValue ?? 0);
  const hasPoint = job.locationLat != null && job.locationLng != null;

  return (
    <aside className={cn(materialCard, 'flex flex-col gap-4 p-5')}>
      <Block title="Project">
        <p className={cn('break-words', job.projectName ? 'font-medium text-foreground' : 'text-muted-foreground')}>{job.projectName || 'No project name'}</p>
        <p className="whitespace-pre-line break-words text-muted-foreground">{job.projectDetails || 'No project details'}</p>
      </Block>

      <Block title="LPO and quotation">
        <dl>
          <JobFact label="LPO" value={job.lpoNumber} />
          <JobFact label="LPO value" value={lpoValue ? formatAmount(lpoValue, currencyCode) : null} />
          <JobFact label="LPO date" value={formatDate(job.lpoDate)} />
          <JobFact label="Quotation" value={job.quotationNumber} />
          <JobFact label="Quotation date" value={formatDate(job.quotationDate)} />
        </dl>
      </Block>

      <Block title="Timeline">
        <dl>
          <JobFact label="Start" value={formatDate(job.startDate)} />
          <JobFact label="End" value={formatDate(job.endDate)} />
        </dl>
      </Block>

      <Block title="Location">
        <p className={cn('whitespace-pre-line break-words', !job.address && 'text-muted-foreground')}>{job.address || 'No address'}</p>
        <p className="mt-0.5 break-words text-xs text-muted-foreground">
          {job.locationName || 'No location name'} · {hasPoint ? `${job.locationLat}, ${job.locationLng}` : 'no map point'}
        </p>
      </Block>

      <Block title="Contacts">
        <p className="text-xs text-muted-foreground">Main contact: {job.contactPerson || 'not set'}</p>
        {contacts.map((contact, index) => (
          <div key={`${contact.name ?? 'contact'}-${index}`} className="mt-2 break-words">
            <p className="font-medium text-foreground">
              {contact.name || 'No name'}{' '}
              <span className="text-xs font-normal text-muted-foreground">{[contact.label, contact.designation].filter(Boolean).join(' · ')}</span>
            </p>
            {contact.number ? <p><a className={materialLink} href={`tel:${contact.number.replace(/[^\d+]/g, '')}`}>{contact.number}</a></p> : null}
            {contact.email ? <p className="break-all"><a className={materialLink} href={`mailto:${contact.email}`}>{contact.email}</a></p> : null}
          </div>
        ))}
        {contacts.length === 0 ? <p className="text-muted-foreground">No additional contacts.</p> : null}
      </Block>

      {quotation?.linked ? (
        <Block title="Quotation documents">
          <p className="mb-2 text-xs text-muted-foreground">Latest file of each type from the quotation.</p>
          <QuotationDocumentLinks files={quotation.documents} />
        </Block>
      ) : null}

      <Block title="More details">
        <dl>
          <JobFact label="Sales person" value={job.salesPerson} />
          <JobFact label="Project type" value={job.projectType} />
          <JobFact label="Quantity or area" value={job.projectQtyArea} />
          <JobFact label="Expertise needed" value={job.requiredExpertises?.join(', ')} />
        </dl>
      </Block>
    </aside>
  );
}
