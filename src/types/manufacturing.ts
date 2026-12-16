/** One eye of a prescription. */
export interface Eye {
  sphere: number;
  cylinder: number;
  axis: number;
  add: number;
}

/** One file of an order as the cloud describes it in the wait's data. */
export interface OrderAsset {
  as: 'frame' | 'prescription';
  sha256: string;
  size: number;
}

/** What every printer serving a sales order must have. */
export interface ManufacturingProfile {
  printerModel: string;
  filament: string;
  nozzle: string;
}

/** One item of a sales order: an order and how many copies of it to make. */
export interface SalesOrderItem {
  orderId: string;
  quantity: number;
  frameStyle: string;
  lensMaterial: string;
  coating: string;
  lotNumber: string;
  prescription: { right: Eye; left: Eye; pd: number };
  assets: OrderAsset[];
  /** The add-ons every unit of this order carries, by slug (`catalog/addons`). Absent when it carries none. */
  addons?: string[];
}

/** A cloud sales order read from its manufacturing escalation. */
export interface SalesOrder {
  salesOrderId: string;
  profile: ManufacturingProfile;
  /** The key the site resolves the cloud wait with. */
  signalKey: string;
  items: SalesOrderItem[];
}

/** A file of an order on the site's disk. */
export interface StagedAsset extends OrderAsset {
  name: string;
}

/** An item with its files on disk. */
export interface StagedItem extends Omit<SalesOrderItem, 'assets'> {
  assets: StagedAsset[];
}

/** What `salesOrderPipeline` starts with. The workflow id is the cloud escalation id. */
export interface SalesOrderInput extends Omit<SalesOrder, 'items'> {
  escalationId: string;
  items: StagedItem[];
  /** A trial's sales order: its outcome goes to the trial's row on the site, not to the cloud. */
  trial?: boolean;
  /** The line that makes it. Unset, its sales order number picks the line: odd automated, even manual. */
  line?: string;
}

/** What `manualOrder` starts with: every frame of one sales order, made by hand as one set. */
export interface ManualOrderInput {
  escalationId: string;
  salesOrderId: string;
  profile: ManufacturingProfile;
  line: string;
  /** Every frame, in item order, with the printer reserved for its first print. */
  frames: Array<{ unitId: string; item: StagedItem; serialNumber: string }>;
}

/** What `manualPrint` starts with: one frame's print, on its reserved printer or on the next one free on its line. */
export interface FramePrintInput {
  unitId: string;
  escalationId: string;
  salesOrderId: string;
  item: StagedItem;
  profile: ManufacturingProfile;
  line: string;
  attempt: number;
  serialNumber?: string;
}

/** What `orderPipeline` starts with: one physical unit, its files, and where its sales order waits. */
export interface OrderPipelineInput {
  unitId: string;
  /** The sales order's run: its work directory and the cloud escalation. */
  escalationId: string;
  salesOrderId: string;
  item: StagedItem;
  profile: ManufacturingProfile;
  line: string;
  /** The printer reserved for the unit's first print. */
  serialNumber: string;
}

/** What the site tells the cloud when the sales order's bag is collated. */
export interface ManufacturingOutcome extends Record<string, unknown> {
  completed: boolean;
  site: string;
  salesOrderId?: string;
  bagKey?: string;
  units?: string[];
  notes?: string;
}
