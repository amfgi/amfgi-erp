'use client';

import { useParams } from 'next/navigation';

import JobDetailsView from '@/components/jobs/details/JobDetailsView';

export default function CustomerJobDetailsPage() {
  const params = useParams();
  const id = params.id as string;
  return <JobDetailsView key={id} jobId={id} />;
}
