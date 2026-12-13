export type SecondDegreeVisibility = {
  headline: boolean;
  bio: boolean;
  city: boolean;
  tags: boolean;
  job: boolean;
  nationality: boolean;
  skills: boolean;
  hobbies: boolean;
};

export const DEFAULT_SECOND_DEGREE_VISIBILITY: SecondDegreeVisibility = {
  headline: true,
  bio: true,
  city: true,
  tags: true,
  job: true,
  nationality: false,
  skills: true,
  hobbies: true,
};

export type GraphNode = {
  id: string;
  /** 0 = self, 1 = 1st-degree, 2 = 2nd-degree, 3+ = anonymous */
  degree: number;
  full_name: string | null;
  avatar_url: string | null;
  headline: string | null;
  bio: string | null;
  city: string | null;
  tags: string[] | null;
  job: string | null;
  nationality: string | null;
  skills: string[] | null;
  hobbies: string[] | null;
  mutual_ids: string[] | null;
  met_at: string | null;
  met_location: string | null;
  appreciation_count: number | null;
};

export type GraphEdge = {
  source: string;
  target: string;
};

export type GraphStats = {
  my_subgraph_size: number;
  total_subgraphs: number;
  total_nodes: number;
};

export type NetworkGraph = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats?: GraphStats;
};

export type SubgraphActivityItem = {
  id: string;
  created_at: string;
  met_location: string;
  merged_subgraph_from: number | null;
  merged_subgraph_to: number | null;
  label_a: string;
  label_b: string;
};

export type UserProfile = {
  id: string;
  full_name: string;
  avatar_url: string | null;
  headline: string;
  bio: string;
  city: string;
  tags: string[];
  job: string;
  nationality: string;
  skills: string[];
  hobbies: string[];
  second_degree_visibility: SecondDegreeVisibility;
};

export type IntroStatus =
  | 'pending_mediator'
  | 'pending_target'
  | 'accepted'
  | 'declined'
  | 'expired';

export type MeetupProposalStatus =
  | 'proposed'
  | 'accepted'
  | 'superseded'
  | 'declined'
  | 'expired';

export type MeetupProposal = {
  id: string;
  intro_request_id: string;
  proposer_id: string;
  proposed_at: string;
  location_name: string;
  recognition_cue: string;
  status: MeetupProposalStatus;
  created_at: string;
};

export type MeetupStage =
  | 'unscheduled'
  | 'proposed'
  | 'confirmed'
  | 'connected';

export type MeetupSummary = {
  intro_request_id: string;
  created_at: string;
  requester_id: string;
  mediator_id: string;
  target_id: string;
  ac_connected: boolean;
  i_appreciated: boolean;
  appreciation_count?: number;
  meetup_stage?: MeetupStage;
  mediator_name: string;
  requester_display_name: string;
  target_display_name: string;
  proposals: MeetupProposal[];
};

export type SharedOverlaps = {
  shared_tags: string[];
  shared_skills: string[];
  shared_hobbies: string[];
  same_city: boolean;
  city: string | null;
  same_nationality: boolean;
  nationality: string | null;
};
