type Listing = {company:string;title:string;url:string;description:string;location:string};
export function employerOpenings(request?:typeof fetch): Promise<(Listing & {applyUrl:string})[]>;
export function currentEmailOpening(job:Omit<Listing,'location'> & {id:string;location?:string}, request?:typeof fetch): Promise<boolean>;
