export interface PipeStage {
  id: string;
  name: string;
  kind: 'applied' | 'screen' | 'interview' | 'assignment' | 'offer' | 'hired' | 'rejected';
  sla_days: number | null;
}
export interface PipeApp {
  id: string;
  candidateId: string;
  stageId: string;
  status: string;
  stageEnteredAt: string;
  appliedAt: string;
  rejectReason: string | null;
  name: string;
  email: string | null;
  title: string | null;
  company: string | null;
  source: string | null;
  tags: string[];
}
