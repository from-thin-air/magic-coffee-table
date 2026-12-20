import type { ArtifactDecision } from './retention/types.js';

/** One block of lines per artifact: the verdict, its details, then each reason. */
export function describeDecisions(decisions: ArtifactDecision[]): string[] {
  return decisions.flatMap(({ outcome, artifact, reasons }) => {
    const { run } = artifact;
    const details = [
      `${String(artifact.sizeInBytes)} bytes`,
      `created ${artifact.createdAt ?? 'unknown'}`,
      `expires ${artifact.expiresAt ?? 'unknown'}`,
      `branch ${run?.headBranch ?? 'unknown'}`,
      `run ${run === null ? 'unknown' : String(run.runId)}`,
      ...(artifact.expired ? ['already expired'] : []),
    ];
    return [
      `${outcome === 'delete' ? 'DELETE' : 'RETAIN'} #${String(artifact.id)} ${artifact.name} (${details.join(', ')})`,
      ...reasons.map(({ code, message }) => `    ${code}: ${message}`),
    ];
  });
}
