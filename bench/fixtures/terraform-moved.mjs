// Ressources Terraform déplacées entre fichiers ou renommées par un bloc moved : rien n'est détruit, aucun constat.
const lines = (...l) => l.join('\n') + '\n';

export const base = {
  'infra/main.tf': lines('resource "aws_s3_bucket" "logs" {', '  bucket = "logs"', '}', 'resource "aws_instance" "old" {', '  ami = "a"', '}', 'resource "aws_db_instance" "main" {', '  engine = "pg"', '}'),
  'infra/vars.tf': lines('variable "region" {', '  default = "eu-west-3"', '}'),
};
export const head = {
  'infra/main.tf': lines('resource "aws_instance" "web" {', '  ami = "a"', '}', 'moved {', '  from = aws_instance.old', '  to   = aws_instance.web', '}', 'resource "aws_db_instance" "main" {', '  engine = "pg"', '}'),
  'infra/vars.tf': lines('variable "region" {', '  default = "eu-west-3"', '}', 'resource "aws_s3_bucket" "logs" {', '  bucket = "logs"', '}'),
};

export const expected = {
  tags: { persona: ['devops'], tech: ['terraform'] },
  must: [],
  mustNot: ['infra.tf-destroy:*'],
  maxFindings: 2,
};
